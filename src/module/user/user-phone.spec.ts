import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

jest.mock('../../config/supabase', () => ({ supabaseAdmin: null }));

import { UserRole } from './user.entity';
import { UserService } from './user.service';

describe('UserService: teléfono y Telegram', () => {
  let users: any[];
  let repo: { findOne: jest.Mock; update: jest.Mock };
  let service: UserService;

  const add = (id: string, role: UserRole, placeId: string | null, extra = {}) =>
    users.push({ id, role, placeId, phone: null, telegramUserId: null, ...extra });

  beforeEach(() => {
    users = [];
    add('admin', UserRole.ADMIN, null);
    add('hm', UserRole.HEAD_MANAGER, 'p1');
    add('hm2', UserRole.HEAD_MANAGER, 'p1');
    add('mgr', UserRole.MANAGER, 'p1');
    add('staff', UserRole.STAFF, 'p1', { phone: '+61412345678', telegramUserId: '77' });
    add('adminP1', UserRole.ADMIN, 'p1');
    add('other', UserRole.STAFF, 'p2');
    repo = {
      findOne: jest.fn(async ({ where }) =>
        users.find((u) => Object.entries(where).every(([k, v]) => u[k] === v)) ?? null,
      ),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    service = new UserService(repo as any, {} as any);
  });

  it.each([
    ['hm', 'mgr'],
    ['hm', 'staff'],
    ['hm', 'hm'],
    ['admin', 'other'],
    ['admin', 'hm'],
  ])('%s puede editar el teléfono de %s', async (editor, target) => {
    await expect(
      service.updatePhone(target, '0499 999 999', editor),
    ).resolves.toEqual({ id: target, phone: '+61499999999', telegramLinked: false });
  });

  it.each([
    ['hm', 'other'], // otro local
    ['hm', 'hm2'],
    ['hm', 'adminP1'], // podría operar el bot como admin
    ['mgr', 'staff'],
  ])('%s no puede editar el teléfono de %s', async (editor, target) => {
    await expect(
      service.updatePhone(target, '0499999999', editor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('borrar el teléfono desvincula Telegram', async () => {
    await service.updatePhone('staff', null, 'hm');
    expect(repo.update).toHaveBeenCalledWith(
      { id: 'staff' },
      { phone: null, telegramUserId: null },
    );
  });

  it('guardar el mismo teléfono no desvincula', async () => {
    const result = await service.updatePhone('staff', '0412345678', 'hm');
    expect(result.telegramLinked).toBe(true);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('rechaza un teléfono inválido y uno repetido', async () => {
    await expect(service.updatePhone('mgr', '123', 'hm')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    repo.update.mockRejectedValue({ code: '23505' });
    await expect(
      service.updatePhone('mgr', '0412345678', 'hm'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('vincula por teléfono', async () => {
    users.find((u) => u.id === 'mgr').phone = '+61400000001';
    await expect(service.linkTelegram('88', '61400000001')).resolves.toMatchObject({
      id: 'mgr',
    });
    expect(repo.update.mock.calls[0][1]).toEqual({ telegramUserId: '88' });
  });

  it('repetir la vinculación con la misma cuenta funciona', async () => {
    await expect(service.linkTelegram('77', '+61412345678')).resolves.toMatchObject({
      id: 'staff',
    });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('404 si el teléfono no está cargado, 409 si ya hay otro vínculo', async () => {
    await expect(service.linkTelegram('88', '61400000009')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    repo.update.mockResolvedValue({ affected: 0 });
    await expect(service.linkTelegram('88', '61412345678')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
