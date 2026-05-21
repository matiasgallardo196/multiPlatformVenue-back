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

  describe('GET /places (scope by role)', () => {
    it('STAFF de Sydney ve SOLO su propio local (no otros de la ciudad)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B Sydney' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'Z Melbourne' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(staff.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeA.id);
      expect(ids).not.toContain(placeB.id);
      expect(ids).not.toContain(placeMel.id);
    });

    it('MANAGER de Sydney ve TODOS los places de Sydney (directorio de la ciudad)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B Sydney' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'Z Melbourne' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(mgr.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeA.id);
      expect(ids).toContain(placeB.id);
      expect(ids).not.toContain(placeMel.id);
    });

    it('MANAGER de Sydney NO ve places de Melbourne (sin sharing)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http).get('/places').set(asUser(mgr.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).not.toContain(placeMel.id);
    });

    it('MANAGER con sharing (venue de Melbourne acepta bans de su placeId) → SÍ ve ese venue', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      // Melbourne place accepts bans from Sydney placeA
      await store.seedPlaceSettings({
        placeId: placeMel.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get('/places').set(asUser(mgr.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toContain(placeMel.id);
      expect(ids).toContain(placeA.id);
    });

    it('STAFF con sharing igual ve SOLO su local (sharing es capacidad de manager)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      await store.seedPlaceSettings({
        placeId: placeMel.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get('/places').set(asUser(staff.id));
      expect(res.status).toBe(200);
      const ids = (res.body as any[]).map((p) => p.id);
      expect(ids).toEqual([placeA.id]);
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
    it('MANAGER de Sydney pidiendo place de otra ciudad sin sharing → 403', async () => {
      const placeSyd = await store.seedPlace({ city: 'Sydney', name: 'S' });
      const placeMel = await store.seedPlace({ city: 'Melbourne', name: 'M' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeSyd.id });

      const res = await request(http)
        .get(`/places/${placeMel.id}`)
        .set(asUser(mgr.id));
      expect(res.status).toBe(403);
    });

    it('MANAGER de Sydney pidiendo place de same-city → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http)
        .get(`/places/${placeB.id}`)
        .set(asUser(mgr.id));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(placeB.id);
    });

    it('STAFF pidiendo otro place de su misma ciudad → 403 (solo su propio local)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http)
        .get(`/places/${placeB.id}`)
        .set(asUser(staff.id));
      expect(res.status).toBe(403);
    });

    it('STAFF pidiendo su propio place → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http)
        .get(`/places/${placeA.id}`)
        .set(asUser(staff.id));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(placeA.id);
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
      // MANAGER sees the whole city directory (STAFF would see only its own).
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http)
        .get('/places')
        .query({ page: 1, limit: 10 })
        .set(asUser(mgr.id));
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

  describe('GET /places/:id/settings/incoming-shares', () => {
    it('lista ofertas entrantes con flag accepted (pending + accepted)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A offers' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B offers' });
      const placeMe = await store.seedPlace({ city: 'Melbourne', name: 'Me offers' });
      // A and B both offer to share persons with Me.
      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeMe.id],
      });
      await store.seedPlaceSettings({
        placeId: placeB.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeMe.id],
      });
      // Me has accepted A but not B yet.
      await store.seedPlaceSettings({
        placeId: placeMe.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });
      const hmMe = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeMe.id,
      });

      const res = await request(http)
        .get(`/places/${placeMe.id}/settings/incoming-shares`)
        .set(asUser(hmMe.id))
        .expect(200);

      const byId: Record<string, any> = {};
      for (const o of res.body) byId[o.sourcePlaceId] = o;
      expect(byId[placeA.id].accepted).toBe(true);
      expect(byId[placeB.id].accepted).toBe(false);
      expect(byId[placeB.id].sourcePlaceName).toBe('B offers');
    });

    it('HEAD_MANAGER de otro venue → 403', async () => {
      const placeMe = await store.seedPlace({ city: 'Sydney', name: 'Me' });
      const placeOther = await store.seedPlace({ city: 'Sydney', name: 'Other' });
      const hmOther = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeOther.id,
      });

      await request(http)
        .get(`/places/${placeMe.id}/settings/incoming-shares`)
        .set(asUser(hmOther.id))
        .expect(403);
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
