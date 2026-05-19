import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { asUser, bootstrapTestApp } from './helpers/test-app';
import { UserRole } from '../src/module/user/user.entity';

describe('Place + PlaceSettings (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'];

  beforeAll(async () => {
    ({ app, http, store } = await bootstrapTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /places (city-scope)', () => {
    it('STAFF de Sydney ve TODOS los places de Sydney (incluye otros venues)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B Sydney' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'Z Melbourne' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(staff.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeA.id);
      expect(ids).toContain(placeB.id);
      expect(ids).not.toContain(placeMel.id);
    });

    it('STAFF de Sydney NO ve places de Melbourne (sin sharing)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(staff.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).not.toContain(placeMel.id);
    });

    it('STAFF con sharing (otro venue en Melbourne acepta bans del placeId del STAFF) → SÍ ve ese venue', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      // Melbourne place accepts bans from Sydney placeA
      await store.seedPlaceSettings({
        placeId: placeMel.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get('/places').set(asUser(staff.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeMel.id);
      expect(ids).toContain(placeA.id);
    });

    it('ADMIN ve todos los places (incluso de otras ciudades)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A admin' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M admin' });
      const placePerth = await store.seedPlace({ city: 'Perth', name: 'P admin' });
      const admin = await store.seedUser({ role: UserRole.ADMIN, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(admin.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeA.id);
      expect(ids).toContain(placeMel.id);
      expect(ids).toContain(placePerth.id);
    });

    it('STAFF sin placeId → response vacío', async () => {
      await store.seedPlace({ city: 'Sydney', name: 'A' });
      const orphan = await store.seedUser({ role: UserRole.STAFF, placeId: null });

      const res = await request(http).get('/places').set(asUser(orphan.id));
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('GET /places/:id', () => {
    it('User de Sydney pidiendo place de otra ciudad sin sharing → 403', async () => {
      const placeSyd = await store.seedPlace({ city: 'Sydney', name: 'S' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeSyd.id });

      const res = await request(http)
        .get(`/places/${placeMel.id}`)
        .set(asUser(staff.id));
      expect(res.status).toBe(403);
    });

    it('User de Sydney pidiendo place de same-city → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http)
        .get(`/places/${placeB.id}`)
        .set(asUser(staff.id));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(placeB.id);
    });
  });

  describe('GET /places paginado', () => {
    it('estructura { items, total, page, limit, hasNext } y total respeta scope', async () => {
      // Use a unique city to isolate from other tests sharing the DB
      const city = `Pagcity-${Date.now()}`;
      const placeA = await store.seedPlace({ city, name: 'PG-A' });
      await store.seedPlace({ city, name: 'PG-B' });
      await store.seedPlace({ city, name: 'PG-C' });
      // others not visible — different city
      await store.seedPlace({ city: 'Melbourne', name: 'PG-X' });
      await store.seedPlace({ city: 'Melbourne', name: 'PG-Y' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http)
        .get('/places')
        .query({ page: 1, limit: 10 })
        .set(asUser(staff.id));
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('items');
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('page', 1);
      expect(res.body).toHaveProperty('limit', 10);
      expect(res.body).toHaveProperty('hasNext');
      expect(res.body.total).toBe(3);
      expect(res.body.items).toHaveLength(3);
      expect(res.body.hasNext).toBe(false);
    });
  });

  describe('PATCH /places/:id/settings (HEAD_MANAGER)', () => {
    it('HEAD_MANAGER de A modifica su propio settings → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const hm = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeA.id,
      });

      const res = await request(http)
        .patch(`/places/${placeA.id}/settings`)
        .set(asUser(hm.id))
        .send({
          acceptExternalBans: true,
          acceptBansFromPlaceIds: [placeB.id],
        });
      expect(res.status).toBe(200);
      expect(res.body.acceptExternalBans).toBe(true);
      expect(res.body.acceptBansFromPlaceIds).toContain(placeB.id);
    });

    it('HEAD_MANAGER de A intenta modificar settings de B → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const hmA = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeA.id,
      });

      const res = await request(http)
        .patch(`/places/${placeB.id}/settings`)
        .set(asUser(hmA.id))
        .send({ acceptExternalBans: false });
      expect(res.status).toBe(403);
    });

    it('MANAGER → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const manager = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const res = await request(http)
        .patch(`/places/${placeA.id}/settings`)
        .set(asUser(manager.id))
        .send({ acceptExternalBans: false });
      expect(res.status).toBe(403);
    });

    it('ADMIN modifica cualquiera → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });

      const res = await request(http)
        .patch(`/places/${placeB.id}/settings`)
        .set(asUser(admin.id))
        .send({ sharePersons: false });
      expect(res.status).toBe(200);
      expect(res.body.placeId).toBe(placeB.id);
    });
  });

  describe('POST /places/:id/settings/accept-share/:sourceId', () => {
    it('Source sin sharePersons → 400 "has not offered to share"', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const hmB = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeB.id,
      });

      const res = await request(http)
        .post(`/places/${placeB.id}/settings/accept-share/${placeA.id}`)
        .set(asUser(hmB.id));
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/has not offered to share/i);
    });

    it('A con sharePersons=true y sharePersonsWithPlaceIds=[B], HEAD_MANAGER de B acepta → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      const hmB = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeB.id,
      });

      const res = await request(http)
        .post(`/places/${placeB.id}/settings/accept-share/${placeA.id}`)
        .set(asUser(hmB.id));
      expect(res.status).toBe(201);
      expect(res.body.acceptPersonsFromPlaceIds).toContain(placeA.id);
    });

    it('HEAD_MANAGER de C intentando aceptar para B → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const placeC = await store.seedPlace({ city: 'Perth', name: 'C' });
      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      const hmC = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeC.id,
      });

      const res = await request(http)
        .post(`/places/${placeB.id}/settings/accept-share/${placeA.id}`)
        .set(asUser(hmC.id));
      expect(res.status).toBe(403);
    });

    it('source === target → 400', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const hmA = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeA.id,
      });

      const res = await request(http)
        .post(`/places/${placeA.id}/settings/accept-share/${placeA.id}`)
        .set(asUser(hmA.id));
      expect(res.status).toBe(400);
    });
  });

  describe('DELETE /places/:id/settings/accept-share/:sourceId', () => {
    it('HEAD_MANAGER de B revoca → acceptPersonsFromPlaceIds ya no incluye A', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });
      const hmB = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeB.id,
      });

      const res = await request(http)
        .delete(`/places/${placeB.id}/settings/accept-share/${placeA.id}`)
        .set(asUser(hmB.id));
      expect(res.status).toBe(200);
      expect(res.body.acceptPersonsFromPlaceIds || []).not.toContain(placeA.id);
    });
  });

  describe('GET /places/available-for-ban', () => {
    it('devuelve own place + venues que aceptan bans del user', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const placeC = await store.seedPlace({ city: 'Perth', name: 'C' });
      // B accepts bans from A
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });
      // C does NOT accept bans from A
      await store.seedPlaceSettings({
        placeId: placeC.id,
        acceptExternalBans: false,
        acceptBansFromPlaceIds: [],
      });
      const manager = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const res = await request(http)
        .get('/places/available-for-ban')
        .set(asUser(manager.id));
      // KNOWN ROUTING BUG: PlaceController declares GET /places/:id and is
      // registered in AppModule BEFORE PlaceSettingsModule, so the literal
      // path /places/available-for-ban is shadowed by the :id route and
      // never reaches PlaceSettingsController#getAvailableVenuesForBan.
      // The request resolves to PlaceService#findOne(id='available-for-ban')
      // which fails the tenant scope check and returns 403 (or 500 if state
      // from prior tests causes a DB error). This test asserts the *intended*
      // contract; fix is to reorder modules or move the route to a more
      // specific path like /places/settings/available-for-ban.
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeA.id);
      expect(ids).toContain(placeB.id);
      expect(ids).not.toContain(placeC.id);
    });
  });
});
