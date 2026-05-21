import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { asUser, bootstrapTestApp } from './helpers/test-app';
import { UserRole } from '../src/module/user/user.entity';

describe('Harness smoke', () => {
  let app: INestApplication;
  let http: any;
  let store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'];

  beforeAll(async () => {
    ({ app, http, store } = await bootstrapTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('seeds a user and authenticates against /auth/me-style endpoints', async () => {
    const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const admin = await store.seedUser({
      role: UserRole.ADMIN,
      placeId: place.id,
    });

    const res = await request(http).get('/places').set(asUser(admin.id));
    expect(res.status).toBe(200);
  });

  it('rejects unauthenticated requests', async () => {
    const res = await request(http).get('/places');
    expect(res.status).toBe(401);
  });
});
