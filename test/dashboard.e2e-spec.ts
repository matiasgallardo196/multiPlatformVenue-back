import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { asUser, bootstrapTestApp } from './helpers/test-app';
import { UserRole } from '../src/module/user/user.entity';
import { PersonAccessType } from '../src/shared/entities/personPlaceAccess.entity';

/**
 * E2E tests for /dashboard/summary.
 *
 * CRITICAL invariant under test:
 *   dashboard.totals.totalPersons MUST equal /persons total for the same
 *   user. Previously the dashboard relied on TenantScopeService which
 *   included same-city peers, inflating the count vs the /persons list.
 *   countAccessiblePersons now mirrors PersonService.getAccessiblePersonIds.
 *
 * If these two numbers diverge again, the regression tests below should
 * fail loudly.
 */
describe('Dashboard E2E (/dashboard/summary)', () => {
  let app: INestApplication;
  let http: any;
  let store: Awaited<ReturnType<typeof bootstrapTestApp>>['store'];
  let dataSource: DataSource;

  beforeAll(async () => {
    ({ app, http, store, dataSource } = await bootstrapTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  // Wipe data between tests. Order matters for FK constraints — clean
  // dependents before parents.
  beforeEach(async () => {
    const tables = [
      'person_place_access',
      'person_history',
      'BannedHistory',
      'BannedPlaces',
      'banned',
      'Persons',
      'place_settings',
      'users',
      'Places',
    ];
    for (const t of tables) {
      try {
        await dataSource.query(`DELETE FROM "${t}"`);
      } catch {
        // table name may differ — best-effort cleanup
      }
    }
  });

  async function seedPersonsInPlace(
    placeId: string,
    count: number,
    granterUserId: string,
  ) {
    const persons = [] as { id: string }[];
    for (let i = 0; i < count; i++) {
      const p = await store.seedPerson({ name: `P-${placeId.slice(0, 4)}-${i}` });
      await store.seedPersonAccess({
        personId: p.id,
        placeId,
        accessType: PersonAccessType.OWNER,
        grantedByUserId: granterUserId,
      });
      persons.push(p);
    }
    return persons;
  }

  it('STAFF: dashboard.totalPersons matches /persons total (regression: TenantScope inflation)', async () => {
    const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const staff = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
    await seedPersonsInPlace(placeA.id, 5, staff.id);

    const [dashRes, persRes] = await Promise.all([
      request(http).get('/dashboard/summary').set(asUser(staff.id)),
      request(http).get('/persons?page=1&limit=100').set(asUser(staff.id)),
    ]);

    expect(dashRes.status).toBe(200);
    expect(persRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(5);
    expect(persRes.body.total).toBe(5);
    // KEY ASSERTION — must coincide. Break if they diverge again.
    expect(dashRes.body.totals.totalPersons).toBe(persRes.body.total);
  });

  it('Same-city peers DO NOT inflate totalPersons (no sharing => isolated)', async () => {
    const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
    const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
    const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

    await seedPersonsInPlace(placeA.id, 3, staffA.id);
    await seedPersonsInPlace(placeB.id, 2, staffB.id);

    const [dashRes, persRes] = await Promise.all([
      request(http).get('/dashboard/summary').set(asUser(staffA.id)),
      request(http).get('/persons?page=1&limit=100').set(asUser(staffA.id)),
    ]);

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(3);
    expect(persRes.body.total).toBe(3);
    expect(dashRes.body.totals.totalPersons).toBe(persRes.body.total);
  });

  it('Bidirectional sharing accepted DOES sum into totalPersons', async () => {
    const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
    const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
    const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

    await seedPersonsInPlace(placeA.id, 3, staffA.id);
    await seedPersonsInPlace(placeB.id, 2, staffB.id);

    // A offers to share with B
    await store.seedPlaceSettings({
      placeId: placeA.id,
      sharePersons: true,
      sharePersonsWithPlaceIds: [placeB.id],
    });
    // B accepts from A
    await store.seedPlaceSettings({
      placeId: placeB.id,
      acceptPersonsFromPlaceIds: [placeA.id],
    });

    const [dashRes, persRes] = await Promise.all([
      request(http).get('/dashboard/summary').set(asUser(staffB.id)),
      request(http).get('/persons?page=1&limit=100').set(asUser(staffB.id)),
    ]);

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(5);
    expect(persRes.body.total).toBe(5);
    expect(dashRes.body.totals.totalPersons).toBe(persRes.body.total);
  });

  it('Sharing offered but NOT accepted: receiver only sees own persons', async () => {
    const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const placeB = await store.seedPlace({ city: 'Sydney', name: 'B' });
    const staffA = await store.seedUser({ role: UserRole.STAFF, placeId: placeA.id });
    const staffB = await store.seedUser({ role: UserRole.STAFF, placeId: placeB.id });

    await seedPersonsInPlace(placeA.id, 3, staffA.id);
    await seedPersonsInPlace(placeB.id, 2, staffB.id);

    // A offers but B does not accept
    await store.seedPlaceSettings({
      placeId: placeA.id,
      sharePersons: true,
      sharePersonsWithPlaceIds: [placeB.id],
    });

    const [dashRes, persRes] = await Promise.all([
      request(http).get('/dashboard/summary').set(asUser(staffB.id)),
      request(http).get('/persons?page=1&limit=100').set(asUser(staffB.id)),
    ]);

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(2);
    expect(persRes.body.total).toBe(2);
    expect(dashRes.body.totals.totalPersons).toBe(persRes.body.total);
  });

  it('ADMIN: totalPersons equals global count', async () => {
    const placeA = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const placeB = await store.seedPlace({ city: 'Melbourne', name: 'B' });
    const admin = await store.seedUser({ role: UserRole.ADMIN, placeId: placeA.id });

    await seedPersonsInPlace(placeA.id, 4, admin.id);
    await seedPersonsInPlace(placeB.id, 3, admin.id);
    // Orphan person without any access — still counted globally for ADMIN.
    await store.seedPerson({ name: 'Orphan' });

    const dashRes = await request(http)
      .get('/dashboard/summary')
      .set(asUser(admin.id));

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(8);
  });

  it('User without placeId (non-admin): totalPersons === 0', async () => {
    await store.seedPlace({ city: 'Sydney', name: 'A' });
    const staff = await store.seedUser({ role: UserRole.STAFF, placeId: null });

    const dashRes = await request(http)
      .get('/dashboard/summary')
      .set(asUser(staff.id));

    expect(dashRes.status).toBe(200);
    expect(dashRes.body.totals.totalPersons).toBe(0);
  });

  it('HEAD_MANAGER: response includes usersUnderManagement', async () => {
    const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
    const head = await store.seedUser({ role: UserRole.HEAD_MANAGER, placeId: place.id });
    await store.seedUser({ role: UserRole.STAFF, placeId: place.id, userName: 'staff-1' });
    await store.seedUser({ role: UserRole.MANAGER, placeId: place.id, userName: 'mgr-1' });

    const res = await request(http).get('/dashboard/summary').set(asUser(head.id));

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('usersUnderManagement');
    expect(Array.isArray(res.body.usersUnderManagement)).toBe(true);
    // Includes self + the two others seeded for the same place.
    expect(res.body.usersUnderManagement.length).toBeGreaterThanOrEqual(3);
  });

  describe('Response shape by role', () => {
    it('STAFF with placeId: totals + placeStats (no usersUnderManagement, no usersByRole)', async () => {
      const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const staff = await store.seedUser({ role: UserRole.STAFF, placeId: place.id });

      const res = await request(http).get('/dashboard/summary').set(asUser(staff.id));

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('totals');
      expect(res.body.totals).toHaveProperty('totalPersons');
      expect(res.body.totals).toHaveProperty('activeBans');
      expect(res.body).toHaveProperty('placeStats');
      expect(res.body).toHaveProperty('placeId', place.id);
      expect(res.body).not.toHaveProperty('usersUnderManagement');
      expect(res.body).not.toHaveProperty('usersByRole');
      expect(res.body).not.toHaveProperty('placesStats');
    });

    it('MANAGER: totals, placeId, placeName, placeStats, recentActivity (no usersUnderManagement)', async () => {
      const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const mgr = await store.seedUser({ role: UserRole.MANAGER, placeId: place.id });

      const res = await request(http).get('/dashboard/summary').set(asUser(mgr.id));

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('totals');
      expect(res.body).toHaveProperty('placeId', place.id);
      expect(res.body).toHaveProperty('placeName');
      expect(res.body).toHaveProperty('placeStats');
      expect(res.body).toHaveProperty('recentActivity');
      expect(res.body).not.toHaveProperty('usersUnderManagement');
    });

    it('HEAD_MANAGER: includes usersUnderManagement on top of MANAGER shape', async () => {
      const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const head = await store.seedUser({ role: UserRole.HEAD_MANAGER, placeId: place.id });

      const res = await request(http).get('/dashboard/summary').set(asUser(head.id));

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('totals');
      expect(res.body).toHaveProperty('placeId', place.id);
      expect(res.body).toHaveProperty('placeName');
      expect(res.body).toHaveProperty('placeStats');
      expect(res.body).toHaveProperty('recentActivity');
      expect(res.body).toHaveProperty('usersUnderManagement');
    });

    it('ADMIN: totals (with totalPlaces/totalUsers), usersByRole, pendingBans, placesStats, recentActivity', async () => {
      const place = await store.seedPlace({ city: 'Sydney', name: 'A' });
      const admin = await store.seedUser({ role: UserRole.ADMIN, placeId: place.id });

      const res = await request(http).get('/dashboard/summary').set(asUser(admin.id));

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('totals');
      expect(res.body.totals).toHaveProperty('totalPersons');
      expect(res.body.totals).toHaveProperty('activeBans');
      expect(res.body.totals).toHaveProperty('totalPlaces');
      expect(res.body.totals).toHaveProperty('totalUsers');
      expect(res.body).toHaveProperty('usersByRole');
      expect(res.body).toHaveProperty('pendingBans');
      expect(res.body).toHaveProperty('placesStats');
      expect(res.body).toHaveProperty('recentActivity');
    });
  });
});
