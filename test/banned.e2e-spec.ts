import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { asUser, bootstrapTestApp } from './helpers/test-app';
import { UserRole } from '../src/module/user/user.entity';
import { BannedPlaceStatus } from '../src/shared/entities/bannedPlace.entity';
import {
  PersonAccessType,
  PersonPlaceAccess,
} from '../src/shared/entities/personPlaceAccess.entity';
import { Banned } from '../src/shared/entities/banned.entity';

/**
 * `seedBan` hard-codes incidentNumber=1 and the column is UNIQUE, so seeding
 * multiple bans in the same test crashes. Patch the saved row to a unique
 * value before the next seed.
 */
async function reincident(
  store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'],
  bannedId: string,
  n: number,
) {
  await store.ds
    .getRepository(Banned)
    .update({ id: bannedId }, { incidentNumber: n });
}

describe('Banned (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'];

  beforeEach(async () => {
    ({ app, http, store } = await bootstrapTestApp());
  });

  afterEach(async () => {
    await app.close();
  });

  // -------------------------------------------------------------------------
  // POST /banneds/import (ADMIN only)
  // -------------------------------------------------------------------------
  describe('POST /banneds/import', () => {
    it('MANAGER → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney' });
      const mgr = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      await request(http)
        .post('/banneds/import')
        .set(asUser(mgr.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(403);
    });

    it('HEAD_MANAGER → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney' });
      const head = await store.seedUser({
        role: UserRole.HEAD_MANAGER,
        placeId: placeA.id,
      });

      await request(http)
        .post('/banneds/import')
        .set(asUser(head.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(403);
    });

    it('STAFF → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const placeB = await store.seedPlace({ city: 'Sydney' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });

      await request(http)
        .post('/banneds/import')
        .set(asUser(staff.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(403);
    });

    it('ADMIN without target consent and without allowCrossOrg → 403 with "opted in" message', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });

      const res = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(403);

      expect(res.body.message).toMatch(/opted in/i);
    });

    it('ADMIN with target consent → 201', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(201);

      expect(res.body.imported).toBe(1);
      expect(res.body.skipped).toBe(0);
      expect(res.body.personsGranted).toBe(1);
    });

    it('ADMIN with allowCrossOrg=true and no consent → 201', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({
          sourcePlaceId: placeA.id,
          targetPlaceId: placeB.id,
          allowCrossOrg: true,
        })
        .expect(201);

      expect(res.body.imported).toBe(1);
      expect(res.body.personsGranted).toBe(1);
    });

    it('source === target → 400', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });

      await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeA.id })
        .expect(400);
    });

    it('source place inexistente → 404', async () => {
      const placeB = await store.seedPlace({ city: 'Sydney' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeB.id,
      });

      // Syntactically valid v4 UUID so the @IsUUID() guard does not 400 first.
      const ghost = '11111111-1111-4111-8111-111111111111';
      await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: ghost, targetPlaceId: placeB.id })
        .expect(404);
    });

    it('target place inexistente → 404', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });

      const ghost = '22222222-2222-4222-8222-222222222222';
      await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: ghost })
        .expect(404);
    });

    it('Idempotency: import twice → second returns imported:0, skipped:N', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res1 = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(201);
      expect(res1.body.imported).toBe(1);
      expect(res1.body.skipped).toBe(0);

      const res2 = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(201);
      expect(res2.body.imported).toBe(0);
      expect(res2.body.skipped).toBe(1);
    });

    it("Creates PersonPlaceAccess (SHARED) for persons target didn't already see", async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const personNew = await store.seedPerson(); // not yet known by B
      const personKnown = await store.seedPerson(); // already accessible at B

      await store.seedPersonAccess({
        personId: personNew.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedPersonAccess({
        personId: personKnown.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedPersonAccess({
        personId: personKnown.id,
        placeId: placeB.id,
        grantedByUserId: creator.id,
      });

      const banNew = await store.seedBan({
        personId: personNew.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });
      await reincident(store, banNew.id, 100);
      await store.seedBan({
        personId: personKnown.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res = await request(http)
        .post('/banneds/import')
        .set(asUser(admin.id))
        .send({ sourcePlaceId: placeA.id, targetPlaceId: placeB.id })
        .expect(201);

      expect(res.body.imported).toBe(2);
      expect(res.body.personsGranted).toBe(1); // only the previously-unknown person

      const accessRepo = store.ds.getRepository(PersonPlaceAccess);
      const newAccess = await accessRepo.findOne({
        where: { personId: personNew.id, placeId: placeB.id },
      });
      expect(newAccess).toBeTruthy();
      expect(newAccess!.accessType).toBe(PersonAccessType.SHARED);
    });
  });

  // -------------------------------------------------------------------------
  // POST /banneds/check-active
  // -------------------------------------------------------------------------
  describe('POST /banneds/check-active', () => {
    it('MANAGER of A passes [A, B] (B other city, no sharing) → only A in results', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const mgr = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: mgr.id,
      });
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: mgr.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id, placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: mgr.id,
      });

      const res = await request(http)
        .post('/banneds/check-active')
        .set(asUser(mgr.id))
        .send({ personId: person.id, placeIds: [placeA.id, placeB.id] })
        .expect(201);

      expect(res.body.personId).toBe(person.id);
      expect(Array.isArray(res.body.activeBans)).toBe(true);
      const placeIds = res.body.activeBans.map((b: any) => b.placeId);
      expect(placeIds).toContain(placeA.id);
      expect(placeIds).not.toContain(placeB.id);
    });

    it('MANAGER of A: same-city placeId B is dropped WITHOUT ban-sharing consent', async () => {
      // Bans are not city-wide. Even within the same city, B is excluded
      // from the check unless B opted in to accept bans from A.
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const mgr = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: mgr.id,
      });
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: mgr.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id, placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: mgr.id,
      });

      const res = await request(http)
        .post('/banneds/check-active')
        .set(asUser(mgr.id))
        .send({ personId: person.id, placeIds: [placeA.id, placeB.id] })
        .expect(201);

      const placeIds = res.body.activeBans.map((b: any) => b.placeId);
      expect(placeIds).toContain(placeA.id);
      expect(placeIds).not.toContain(placeB.id);
    });

    it('MANAGER of A: B is included once B accepts bans from A', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const mgr = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });
      // B opts in to accept bans from A — the ban-sharing consent.
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptExternalBans: true,
        acceptBansFromPlaceIds: [placeA.id],
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: mgr.id,
      });
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: mgr.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id, placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: mgr.id,
      });

      const res = await request(http)
        .post('/banneds/check-active')
        .set(asUser(mgr.id))
        .send({ personId: person.id, placeIds: [placeA.id, placeB.id] })
        .expect(201);

      const placeIds = res.body.activeBans.map((b: any) => b.placeId);
      expect(placeIds).toContain(placeA.id);
      expect(placeIds).toContain(placeB.id);
    });

    it('STAFF → 403', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });
      const person = await store.seedPerson();

      await request(http)
        .post('/banneds/check-active')
        .set(asUser(staff.id))
        .send({ personId: person.id, placeIds: [placeA.id] })
        .expect(403);
    });

    it('ADMIN can query any placeIds regardless of city', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: creator.id,
      });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id, placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res = await request(http)
        .post('/banneds/check-active')
        .set(asUser(admin.id))
        .send({ personId: person.id, placeIds: [placeA.id, placeB.id] })
        .expect(201);

      const placeIds = res.body.activeBans.map((b: any) => b.placeId);
      expect(placeIds).toContain(placeA.id);
      expect(placeIds).toContain(placeB.id);
    });
  });

  // -------------------------------------------------------------------------
  // GET /banneds  (own local + shared, NOT city-wide)
  // -------------------------------------------------------------------------
  describe('GET /banneds (own local + shared)', () => {
    it('STAFF of A in Sydney sees bans of A', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });
      const creator = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeA.id,
        grantedByUserId: creator.id,
      });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creator.id,
      });

      const res = await request(http)
        .get('/banneds')
        .set(asUser(staff.id))
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.some((b: any) => b.id === ban.id)).toBe(true);
    });

    it('STAFF of A does NOT see bans of same-city Place B without sharing', async () => {
      // Bans are NOT city-wide: a ban that only touches Place B is invisible
      // to Place A even though both are in Sydney.
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });
      const creatorB = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeB.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: creatorB.id,
      });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorB.id,
      });

      const res = await request(http)
        .get('/banneds')
        .set(asUser(staff.id))
        .expect(200);

      expect(res.body.some((b: any) => b.id === ban.id)).toBe(false);
    });

    it('STAFF of A sees a ban shared into A (approved BannedPlace for A)', async () => {
      // When a ban is shared into Place A, it gets an approved BannedPlace
      // row for A — so it shows up even though it originated elsewhere.
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });
      const creatorB = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeB.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeB.id,
        grantedByUserId: creatorB.id,
      });
      // Ban originated at B but was shared into A (BannedPlace for both).
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeB.id, placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorB.id,
      });

      const res = await request(http)
        .get('/banneds')
        .set(asUser(staff.id))
        .expect(200);

      expect(res.body.some((b: any) => b.id === ban.id)).toBe(true);
    });

    it('STAFF of A (Sydney) does NOT see bans of Place C (Melbourne) without sharing', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeC = await store.seedPlace({ city: 'Melbourne', name: 'C' });
      const staff = await store.seedUser({
        role: UserRole.STAFF,
        placeId: placeA.id,
      });
      const creatorC = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeC.id,
      });

      const person = await store.seedPerson();
      await store.seedPersonAccess({
        personId: person.id,
        placeId: placeC.id,
        grantedByUserId: creatorC.id,
      });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeC.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorC.id,
      });

      const res = await request(http)
        .get('/banneds')
        .set(asUser(staff.id))
        .expect(200);

      expect(res.body.some((b: any) => b.id === ban.id)).toBe(false);
    });

    it('ADMIN sees bans across cities', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeC = await store.seedPlace({ city: 'Melbourne', name: 'C' });
      const admin = await store.seedUser({
        role: UserRole.ADMIN,
        placeId: placeA.id,
      });
      const creatorA = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeA.id,
      });
      const creatorC = await store.seedUser({
        role: UserRole.MANAGER,
        placeId: placeC.id,
      });

      const p1 = await store.seedPerson();
      const p2 = await store.seedPerson();
      await store.seedPersonAccess({
        personId: p1.id,
        placeId: placeA.id,
        grantedByUserId: creatorA.id,
      });
      await store.seedPersonAccess({
        personId: p2.id,
        placeId: placeC.id,
        grantedByUserId: creatorC.id,
      });
      const banA = await store.seedBan({
        personId: p1.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorA.id,
      });
      await reincident(store, banA.id, 200);
      const banC = await store.seedBan({
        personId: p2.id,
        placeIds: [placeC.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorC.id,
      });

      const res = await request(http)
        .get('/banneds')
        .set(asUser(admin.id))
        .expect(200);

      const ids = res.body.map((b: any) => b.id);
      expect(ids).toContain(banA.id);
      expect(ids).toContain(banC.id);
    });
  });

  // -------------------------------------------------------------------------
  // Detail methods — own local + shared, NOT city-wide
  // -------------------------------------------------------------------------
  describe('GET /banneds/:id (detail access = own + shared)', () => {
    it('STAFF of A (Sydney) reading a ban of C (Melbourne) → 403/404', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeC = await store.seedPlace({ city: 'Melbourne', name: 'C' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const creatorC = await store.seedUser({ role: UserRole.MANAGER, placeId: placeC.id });

      const person = await store.seedPerson();
      await store.seedPersonAccess({ personId: person.id, placeId: placeC.id, grantedByUserId: creatorC.id });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeC.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorC.id,
      });

      const res = await request(http).get(`/banneds/${ban.id}`).set(asUser(staff.id));
      expect([403, 404]).toContain(res.status);
    });

    it('STAFF of A reading a ban of same-city Place B (no sharing) → 403', async () => {
      // Same city is NOT enough — the ban must touch the user's own local.
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const creatorB = await store.seedUser({ role: UserRole.MANAGER, placeId: placeB.id });

      const person = await store.seedPerson();
      await store.seedPersonAccess({ personId: person.id, placeId: placeB.id, grantedByUserId: creatorB.id });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorB.id,
      });

      const res = await request(http).get(`/banneds/${ban.id}`).set(asUser(staff.id));
      expect(res.status).toBe(403);
    });

    it('STAFF of A reading a ban shared into A → 200', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const creatorB = await store.seedUser({ role: UserRole.MANAGER, placeId: placeB.id });

      const person = await store.seedPerson();
      await store.seedPersonAccess({ personId: person.id, placeId: placeB.id, grantedByUserId: creatorB.id });
      const ban = await store.seedBan({
        personId: person.id,
        placeIds: [placeB.id, placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorB.id,
      });

      await request(http).get(`/banneds/${ban.id}`).set(asUser(staff.id)).expect(200);
    });
  });

  describe('GET /banneds/person/:id/active (isPersonBanned = own + shared)', () => {
    it('MANAGER of A: person banned only at same-city B → isBanned false', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });
      const creatorB = await store.seedUser({ role: UserRole.MANAGER, placeId: placeB.id });

      const person = await store.seedPerson();
      await store.seedPersonAccess({ personId: person.id, placeId: placeB.id, grantedByUserId: creatorB.id });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeB.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: creatorB.id,
      });

      const res = await request(http)
        .get(`/banneds/person/${person.id}/active`)
        .set(asUser(mgr.id))
        .expect(200);
      expect(res.body.isBanned).toBe(false);
      expect(res.body.activeCount).toBe(0);
    });

    it('MANAGER of A: person banned at A → isBanned true', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const person = await store.seedPerson();
      await store.seedPersonAccess({ personId: person.id, placeId: placeA.id, grantedByUserId: mgr.id });
      await store.seedBan({
        personId: person.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        createdByUserId: mgr.id,
      });

      const res = await request(http)
        .get(`/banneds/person/${person.id}/active`)
        .set(asUser(mgr.id))
        .expect(200);
      expect(res.body.isBanned).toBe(true);
      expect(res.body.activeCount).toBeGreaterThanOrEqual(1);
    });
  });
});
