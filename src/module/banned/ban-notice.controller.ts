import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { UserRole } from '../user/user.entity';
import { BanNoticeService } from './ban-notice.service';
import { BanNoticeSecretGuard } from './ban-notice-secret.guard';
import { AttachBanNoticeDto } from './dto/attach-ban-notice.dto';

@Controller('banneds')
export class BanNoticeController {
  constructor(private readonly banNoticeService: BanNoticeService) {}

  /** Descarga el PDF del barring notice (mismos permisos que ver el ban). */
  @Roles(UserRole.STAFF)
  @Get(':id/notice')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const userId = (req.user as any)?.userId;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    const file = await this.banNoticeService.downloadNotice(id, userId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Length': String(file.buffer.length),
      'Cache-Control': 'private, no-store',
    });
    res.send(file.buffer);
  }

  /** Callback de n8n: guarda el ID del archivo de Drive generado para el ban. */
  @Public()
  @UseGuards(BanNoticeSecretGuard)
  @Patch(':id/notice')
  attach(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AttachBanNoticeDto,
  ) {
    return this.banNoticeService.attachNotice(id, body.fileId);
  }
}
