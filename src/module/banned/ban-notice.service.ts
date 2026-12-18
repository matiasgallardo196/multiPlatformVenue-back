import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  BadGatewayException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { lastValueFrom } from 'rxjs';
import { Banned } from 'src/shared/entities/banned.entity';
import { BannedService } from './banned.service';
import {
  BAN_NOTICE_DOWNLOAD_URL,
  BAN_NOTICE_SECRET,
} from '../../config/env.loader';

export const BAN_NOTICE_SECRET_HEADER = 'x-ban-notice-secret';

export interface BanNoticeFile {
  buffer: Buffer;
  fileName: string;
}

/**
 * Barring notices: n8n genera el documento en Drive y nos devuelve su ID;
 * la descarga del PDF pasa siempre por acá para respetar los permisos de la app.
 */
@Injectable()
export class BanNoticeService {
  private readonly logger = new Logger(BanNoticeService.name);

  constructor(
    @InjectRepository(Banned)
    private readonly bannedRepository: Repository<Banned>,
    private readonly bannedService: BannedService,
    private readonly httpService: HttpService,
  ) {}

  /**
   * Guarda el ID del notice que generó n8n. Solo se guarda el primero:
   * si el ban ya tiene notice, no se pisa (evita duplicados por reintentos).
   */
  async attachNotice(
    bannedId: string,
    fileId: string,
  ): Promise<{ attached: boolean; noticeFileId: string }> {
    // SQL directo: las columnas son update:false para que ningún save() las pise.
    // La condición IS NULL hace que solo se guarde el primer notice.
    const table = this.bannedRepository.metadata.tablePath;
    const [, affected] = (await this.bannedRepository.query(
      `UPDATE "${table}" SET "noticeFileId" = $1, "noticeGeneratedAt" = now()
       WHERE "id" = $2 AND "noticeFileId" IS NULL`,
      [fileId, bannedId],
    )) as [unknown[], number];

    if (affected) {
      return { attached: true, noticeFileId: fileId };
    }

    const banned = await this.bannedRepository.findOne({
      where: { id: bannedId },
      select: ['id', 'noticeFileId'],
    });
    if (!banned) throw new NotFoundException('Ban not found');

    this.logger.warn(
      `El ban ${bannedId} ya tenía notice (${banned.noticeFileId}); se ignoró ${fileId}`,
    );
    return { attached: false, noticeFileId: banned.noticeFileId as string };
  }

  /** Devuelve el PDF del notice si el usuario tiene acceso al ban. */
  async downloadNotice(bannedId: string, userId: string): Promise<BanNoticeFile> {
    // Reutiliza el control de acceso existente (ADMIN o misma ciudad)
    const banned = await this.bannedService.findOne(bannedId, userId);

    if (!banned.noticeFileId) {
      throw new NotFoundException('This ban has no barring notice yet');
    }
    if (!BAN_NOTICE_DOWNLOAD_URL || !BAN_NOTICE_SECRET) {
      throw new ServiceUnavailableException(
        'Barring notice download is not configured',
      );
    }

    try {
      const response = await lastValueFrom(
        this.httpService.post<ArrayBuffer>(
          BAN_NOTICE_DOWNLOAD_URL,
          { fileId: banned.noticeFileId },
          {
            headers: {
              'content-type': 'application/json',
              [BAN_NOTICE_SECRET_HEADER]: BAN_NOTICE_SECRET,
            },
            responseType: 'arraybuffer',
            timeout: 30000,
          },
        ),
      );
      const buffer = Buffer.from(response.data ?? []);
      if (buffer.length === 0) {
        throw new Error('n8n returned an empty file');
      }
      return {
        buffer,
        fileName: this.buildFileName(banned),
      };
    } catch (error: any) {
      this.logger.error(
        `Error descargando el notice del ban ${bannedId}: ${error?.message ?? error}`,
      );
      throw new BadGatewayException('Could not download the barring notice');
    }
  }

  private buildFileName(banned: Banned): string {
    const name = [banned.person?.name, banned.person?.lastName]
      .filter(Boolean)
      .join(' ');
    const raw = `Barring Notice - ${name || 'ban'} - ${banned.incidentNumber}.pdf`;
    // Solo caracteres seguros para el header Content-Disposition
    return raw.replace(/[^\w .-]/g, '');
  }
}
