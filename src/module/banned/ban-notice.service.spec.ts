import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpService } from '@nestjs/axios';
import {
  BadGatewayException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { Banned } from 'src/shared/entities/banned.entity';

jest.mock('../../config/env.loader', () => ({
  BAN_NOTICE_DOWNLOAD_URL: 'https://n8n.test/webhook/banNoticeDownload',
  BAN_NOTICE_SECRET: 'top-secret',
}));

import { BanNoticeService, BAN_NOTICE_SECRET_HEADER } from './ban-notice.service';
import { BanNoticeSecretGuard } from './ban-notice-secret.guard';
import { BannedService } from './banned.service';

describe('BanNoticeService', () => {
  let service: BanNoticeService;
  let bannedRepo: { query: jest.Mock; findOne: jest.Mock; metadata: { tablePath: string } };
  let bannedService: { findOne: jest.Mock };
  let httpService: { post: jest.Mock };

  beforeEach(async () => {
    bannedRepo = { query: jest.fn(), findOne: jest.fn(), metadata: { tablePath: 'banned' } };
    bannedService = { findOne: jest.fn() };
    httpService = { post: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        BanNoticeService,
        { provide: getRepositoryToken(Banned), useValue: bannedRepo },
        { provide: BannedService, useValue: bannedService },
        { provide: HttpService, useValue: httpService },
      ],
    }).compile();

    service = module.get(BanNoticeService);
  });

  describe('attachNotice', () => {
    it('guarda el fileId cuando el ban todavía no tiene notice', async () => {
      bannedRepo.query.mockResolvedValue([[], 1]);

      const result = await service.attachNotice('ban1', 'file-123');

      expect(result).toEqual({ attached: true, noticeFileId: 'file-123' });
      const [sql, params] = bannedRepo.query.mock.calls[0];
      expect(sql).toContain('UPDATE "banned"');
      expect(sql).toContain('"noticeFileId" IS NULL');
      expect(params).toEqual(['file-123', 'ban1']);
    });

    it('no pisa un notice existente', async () => {
      bannedRepo.query.mockResolvedValue([[], 0]);
      bannedRepo.findOne.mockResolvedValue({ id: 'ban1', noticeFileId: 'file-old' });

      const result = await service.attachNotice('ban1', 'file-new');

      expect(result).toEqual({ attached: false, noticeFileId: 'file-old' });
    });

    it('404 si el ban no existe', async () => {
      bannedRepo.query.mockResolvedValue([[], 0]);
      bannedRepo.findOne.mockResolvedValue(null);

      await expect(service.attachNotice('nope', 'f')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('downloadNotice', () => {
    const banned = {
      id: 'ban1',
      incidentNumber: 42,
      noticeFileId: 'file-123',
      person: { name: 'Adam', lastName: 'Love' },
    };

    it('respeta el control de acceso del ban', async () => {
      bannedService.findOne.mockRejectedValue(new ForbiddenException());

      await expect(service.downloadNotice('ban1', 'u1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(httpService.post).not.toHaveBeenCalled();
    });

    it('404 si el ban no tiene notice', async () => {
      bannedService.findOne.mockResolvedValue({ ...banned, noticeFileId: null });

      await expect(service.downloadNotice('ban1', 'u1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('pide el PDF a n8n con el secreto y devuelve el archivo', async () => {
      bannedService.findOne.mockResolvedValue(banned);
      const pdf = Buffer.from('%PDF-1.4 fake');
      httpService.post.mockReturnValue(of({ data: pdf }));

      const file = await service.downloadNotice('ban1', 'u1');

      const [url, body, config] = httpService.post.mock.calls[0];
      expect(url).toBe('https://n8n.test/webhook/banNoticeDownload');
      expect(body).toEqual({ fileId: 'file-123' });
      expect(config.headers[BAN_NOTICE_SECRET_HEADER]).toBe('top-secret');
      expect(config.responseType).toBe('arraybuffer');
      expect(file.buffer.equals(pdf)).toBe(true);
      expect(file.fileName).toBe('Barring Notice - Adam Love - 42.pdf');
    });

    it('502 si n8n devuelve un archivo vacío', async () => {
      bannedService.findOne.mockResolvedValue(banned);
      httpService.post.mockReturnValue(of({ data: Buffer.alloc(0) }));

      await expect(service.downloadNotice('ban1', 'u1')).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });

    it('502 si n8n falla', async () => {
      bannedService.findOne.mockResolvedValue(banned);
      httpService.post.mockReturnValue(throwError(() => new Error('timeout')));

      await expect(service.downloadNotice('ban1', 'u1')).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });
  });
});

describe('BanNoticeSecretGuard', () => {
  const guard = new BanNoticeSecretGuard();
  const ctx = (headers: Record<string, string>) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ headers }) }),
    }) as unknown as ExecutionContext;

  it('acepta el secreto correcto', () => {
    expect(guard.canActivate(ctx({ [BAN_NOTICE_SECRET_HEADER]: 'top-secret' }))).toBe(true);
  });

  it('rechaza secreto incorrecto o ausente', () => {
    expect(() => guard.canActivate(ctx({ [BAN_NOTICE_SECRET_HEADER]: 'wrong' }))).toThrow(
      UnauthorizedException,
    );
    expect(() => guard.canActivate(ctx({}))).toThrow(UnauthorizedException);
  });
});

describe('BanNoticeService sin configuración', () => {
  it('503 si falta la URL de descarga', async () => {
    jest.resetModules();
    jest.doMock('../../config/env.loader', () => ({
      BAN_NOTICE_DOWNLOAD_URL: undefined,
      BAN_NOTICE_SECRET: undefined,
    }));
    const { BanNoticeService: Svc } = await import('./ban-notice.service');
    const svc = new Svc(
      {} as any,
      { findOne: jest.fn().mockResolvedValue({ id: 'b', noticeFileId: 'f' }) } as any,
      { post: jest.fn() } as any,
    );
    await expect(svc.downloadNotice('b', 'u')).rejects.toThrow(
      'Barring notice download is not configured',
    );
  });
});
