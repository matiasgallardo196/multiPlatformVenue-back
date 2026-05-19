import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { asUser, bootstrapTestApp } from './helpers/test-app';
import { UserRole } from '../src/module/user/user.entity';
import { PersonAccessType } from '../src/shared/entities/personPlaceAccess.entity';
import { BannedPlaceStatus } from '../src/shared/entities/bannedPlace.entity';

describe('Person (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'];

  beforeEach(async () => {
    ({ app, http, store } = await bootstrapTestApp());
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /persons (list)', () => {
    it('should return persons for STAFF with direct PlaceAccess', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      const res = await request(http).get('/persons').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe('John');
    });

    it('should not show persons from same city without direct access or sharing', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });
      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeB.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffB.id });

      const res = await request(http).get('/persons').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });

    it('ADMIN should see all persons regardless of place or sharing', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Melbourne', name: 'Place B' });
      const admin = await store.seedUser({ role: UserRole.ADMIN, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'John' });
      const person2 = await store.seedPerson({ name: 'Jane' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, grantedByUserId: admin.id });
      await store.seedPersonAccess({ personId: person2.id, placeId: placeB.id, grantedByUserId: admin.id });

      const res = await request(http).get('/persons').set(asUser(admin.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
    });

    it('user without placeId should get empty list', async () => {
      const user = await store.seedUser({ role: UserRole.STAFF, placeId: null });
      const res = await request(http).get('/persons').set(asUser(user.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });
  });

  describe('Sharing bidirectional consent', () => {
    it('should NOT show shared persons if only source offers sharing (no accept)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersonsWithPlaceIds: [placeB.id],
      });

      const res = await request(http).get('/persons').set(asUser(staffB.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });

    it('should NOT show shared persons if only destination accepts (no offer)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get('/persons').set(asUser(staffB.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });

    it('should show shared persons when both sides configured', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get('/persons').set(asUser(staffB.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe('John');
    });
  });

  describe('GET /persons/:id', () => {
    it('should allow STAFF to access own place persons', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, grantedByUserId: staffA.id });

      const res = await request(http).get(`/persons/${person1.id}`).set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.name).toBe('John');
    });

    it('should deny access (403) without sharing or direct access', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });
      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, grantedByUserId: staffA.id });

      const res = await request(http).get(`/persons/${person1.id}`).set(asUser(staffB.id));
      expect(res.status).toBe(403);
    });

    it('should allow access with bidirectional sharing', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });
      const person1 = await store.seedPerson({ name: 'John' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });

      const res = await request(http).get(`/persons/${person1.id}`).set(asUser(staffB.id));
      expect(res.status).toBe(200);
      expect(res.body.name).toBe('John');
    });
  });

  describe('Filter: ?accessType=owner', () => {
    it('should return only OWNER access persons for my place', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'Owner Person' });
      const person2 = await store.seedPerson({ name: 'Shared Person' });

      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });
      await store.seedPersonAccess({ personId: person2.id, placeId: placeA.id, accessType: PersonAccessType.SHARED, grantedByUserId: staffA.id });

      const res = await request(http).get('/persons?accessType=owner').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe('Owner Person');
    });

    it('should return empty list if no OWNER persons exist', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'Shared Only' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.SHARED, grantedByUserId: staffA.id });

      const res = await request(http).get('/persons?accessType=owner').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });
  });

  describe('Filter: ?accessType=shared', () => {
    it('should return only SHARED access persons', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'Owner Person' });
      const person2 = await store.seedPerson({ name: 'Shared Person' });

      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });
      await store.seedPersonAccess({ personId: person2.id, placeId: placeA.id, accessType: PersonAccessType.SHARED, grantedByUserId: staffA.id });

      const res = await request(http).get('/persons?accessType=shared').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe('Shared Person');
    });
  });

  describe('Filter: ?ownerPlaceId=<placeId>', () => {
    it('should filter persons by owner place when sharing is enabled', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

      const person1 = await store.seedPerson({ name: 'Person from A' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });

      const person2 = await store.seedPerson({ name: 'Person from B' });
      await store.seedPersonAccess({ personId: person2.id, placeId: placeB.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffB.id });

      await store.seedPlaceSettings({
        placeId: placeA.id,
        sharePersons: true,
        sharePersonsWithPlaceIds: [placeB.id],
      });
      await store.seedPlaceSettings({
        placeId: placeB.id,
        acceptPersonsFromPlaceIds: [placeA.id],
      });

      const res = await request(http)
        .get(`/persons?ownerPlaceId=${placeA.id}`)
        .set(asUser(staffB.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].ownerPlaceId).toBe(placeA.id);
    });
  });

  describe('Filter: ?banStatus=active', () => {
    it('should filter persons with active bans', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const activePerson = await store.seedPerson({ name: 'Active Ban Person' });
      const noBanPerson = await store.seedPerson({ name: 'No Ban Person' });

      await store.seedPersonAccess({ personId: activePerson.id, placeId: placeA.id, grantedByUserId: staffA.id });
      await store.seedPersonAccess({ personId: noBanPerson.id, placeId: placeA.id, grantedByUserId: staffA.id });

      const now = new Date();
      const futureDate = new Date(now.getTime() + 86400000);
      await store.seedBan({
        personId: activePerson.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        startingDate: new Date(now.getTime() - 3600000),
        endingDate: futureDate,
        createdByUserId: staffA.id,
      });

      const res = await request(http).get('/persons?banStatus=active').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe('Active Ban Person');
      expect(res.body.items[0].banStatus).toBe('active');
    });

    it('should not include non-banned persons when filtering by active', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
      const person1 = await store.seedPerson({ name: 'No Ban' });
      await store.seedPersonAccess({ personId: person1.id, placeId: placeA.id, grantedByUserId: staffA.id });

      const res = await request(http).get('/persons?banStatus=active').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });
  });

  describe('Filter combinations', () => {
    it('should apply ?banStatus=expired correctly', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const expiredPerson = await store.seedPerson({ name: 'Expired Ban' });
      const activePerson = await store.seedPerson({ name: 'Active Ban' });

      await store.seedPersonAccess({ personId: expiredPerson.id, placeId: placeA.id, grantedByUserId: staffA.id });
      await store.seedPersonAccess({ personId: activePerson.id, placeId: placeA.id, grantedByUserId: staffA.id });

      const now = new Date();
      const pastDate = new Date(now.getTime() - 86400000);

      await store.seedBan({
        personId: expiredPerson.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        startingDate: new Date(now.getTime() - 7 * 86400000),
        endingDate: pastDate,
        createdByUserId: staffA.id,
      });

      await store.seedBan({
        personId: activePerson.id,
        placeIds: [placeA.id],
        status: BannedPlaceStatus.APPROVED,
        startingDate: new Date(now.getTime() - 3600000),
        endingDate: new Date(now.getTime() + 86400000),
        createdByUserId: staffA.id,
      });

      const res = await request(http).get('/persons?banStatus=expired').set(asUser(staffA.id));
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].banStatus).toBe('expired');
    });
  });

  describe('POST /persons (create)', () => {
    it('MANAGER should create person with auto PersonPlaceAccess', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const managerA = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http)
        .post('/persons')
        .set(asUser(managerA.id))
        .send({ name: 'New Person', lastName: 'Test', gender: 'Male' });

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('New Person');

      const listRes = await request(http).get('/persons').set(asUser(managerA.id));
      expect(listRes.body.items).toHaveLength(1);
      expect(listRes.body.items[0].accessType).toBe(PersonAccessType.OWNER);
    });

    it('STAFF should be denied (403)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const res = await request(http)
        .post('/persons')
        .set(asUser(staffA.id))
        .send({ name: 'New Person', lastName: 'Test', gender: 'Male' });

      expect(res.status).toBe(403);
    });

    it('should not accept placeId in body (only infer from user)', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const placeB = await store.seedPlace({ city: 'Sydney', name: 'Place B' });
      const managerA = await store.seedUser({ role: UserRole.MANAGER, placeId: placeA.id });

      const res = await request(http)
        .post('/persons')
        .set(asUser(managerA.id))
        .send({ name: 'New Person', lastName: 'Test', gender: 'Male', placeId: placeB.id });

      expect(res.status).toBe(201);

      const listRes = await request(http).get('/persons').set(asUser(managerA.id));
      expect(listRes.body.items[0].ownerPlaceId).toBe(placeA.id);
    });
  });

  describe('Filter consistency', () => {
    it('should return different results for different accessType filters', async () => {
      const placeA = await store.seedPlace({ city: 'Sydney', name: 'Place A' });
      const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });

      const p1 = await store.seedPerson({ name: 'Owner' });
      const p2 = await store.seedPerson({ name: 'Shared' });
      await store.seedPersonAccess({ personId: p1.id, placeId: placeA.id, accessType: PersonAccessType.OWNER, grantedByUserId: staffA.id });
      await store.seedPersonAccess({ personId: p2.id, placeId: placeA.id, accessType: PersonAccessType.SHARED, grantedByUserId: staffA.id });

      const ownerRes = await request(http).get('/persons?accessType=owner').set(asUser(staffA.id));
      const sharedRes = await request(http).get('/persons?accessType=shared').set(asUser(staffA.id));
      const noFilterRes = await request(http).get('/persons').set(asUser(staffA.id));

      expect(ownerRes.body.items).toHaveLength(1);
      expect(ownerRes.body.items[0].name).toBe('Owner');
      expect(sharedRes.body.items).toHaveLength(1);
      expect(sharedRes.body.items[0].name).toBe('Shared');
      expect(noFilterRes.body.items).toHaveLength(2);
    });
  });

  describe('Authentication & Authorization', () => {
    it('should reject unauthenticated requests', async () => {
      const res = await request(http).get('/persons');
      expect(res.status).toBe(401);
    });
  });
});
