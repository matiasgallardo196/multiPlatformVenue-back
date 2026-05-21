/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  INestApplication,
  ValidationPipe,
  ClassSerializerInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { AuthService } from '../../src/module/auth/auth.service';
import { User } from '../../src/module/user/user.entity';
import { getTestDataSource } from './pg-mem-setup';
import { TestStore, makeTestStore } from './test-store';

/**
 * Bootstraps the real AppModule against a pg-mem in-memory Postgres.
 * Auth is stubbed: callers pass `Authorization: Bearer test:<userId>`
 * and the harness resolves that user from the DB.
 *
 * Usage:
 *   const { app, http, store } = await bootstrapTestApp();
 *   const { user } = await store.seedUser({ role: ADMIN });
 *   await request(http).get('/places').set(asUser(user.id)).expect(200);
 *   await app.close();
 */
export async function bootstrapTestApp(): Promise<{
  app: INestApplication;
  http: any;
  store: TestStore;
  dataSource: DataSource;
}> {
  const { ds } = await getTestDataSource();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(getDataSourceToken())
    .useValue(ds)
    .overrideProvider(DataSource)
    .useValue(ds)
    .overrideProvider(AuthService)
    .useValue({
      validateToken: async (token: string) => {
        if (!token || !token.startsWith('test:')) {
          throw new Error('Test auth: token must look like "test:<userId>"');
        }
        const userId = token.slice('test:'.length);
        const user = await ds.getRepository(User).findOne({
          where: { id: userId },
          relations: ['place'],
        });
        if (!user) throw new Error(`Test auth: no user with id ${userId}`);
        return {
          userId: user.id,
          supabaseUserId: user.supabaseUserId,
          userName: user.userName,
          email: user.email || '',
          role: user.role,
          placeId: user.placeId || null,
          city: user.place?.city ?? null,
        };
      },
      register: jest.fn(),
    })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false,
      transform: true,
    }),
  );
  app.useGlobalInterceptors(
    new ClassSerializerInterceptor(app.get(Reflector), {
      excludeExtraneousValues: false,
      enableImplicitConversion: true,
    } as any),
  );

  await app.init();
  return { app, http: app.getHttpServer(), store: makeTestStore(ds), dataSource: ds };
}

/**
 * Authorization header for a seeded user.
 */
export function asUser(userId: string): Record<string, string> {
  return { Authorization: `Bearer test:${userId}` };
}
