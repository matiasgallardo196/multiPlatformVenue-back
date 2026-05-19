/* eslint-disable @typescript-eslint/no-explicit-any */
import { DataSource } from 'typeorm';
import { User, UserRole } from '../../src/module/user/user.entity';
import { Place } from '../../src/shared/entities/place.entity';
import { Person } from '../../src/shared/entities/person.entity';
import { Banned } from '../../src/shared/entities/banned.entity';
import {
  BannedPlace,
  BannedPlaceStatus,
} from '../../src/shared/entities/bannedPlace.entity';
import { BannedHistory } from '../../src/shared/entities/bannedHistory.entity';
import {
  PersonPlaceAccess,
  PersonAccessType,
} from '../../src/shared/entities/personPlaceAccess.entity';
import { PlaceSettings } from '../../src/shared/entities/placeSettings.entity';

/**
 * Seed helpers that talk to the real pg-mem DataSource through the
 * actual TypeORM repositories. Tests write declarative scenarios using
 * these and then exercise endpoints with supertest.
 */
export interface TestStore {
  seedPlace(opts?: Partial<Place> & { city?: string; name?: string }): Promise<Place>;
  seedUser(opts: {
    role: UserRole;
    placeId?: string | null;
    userName?: string;
    email?: string | null;
  }): Promise<User>;
  seedPerson(opts?: Partial<Person>): Promise<Person>;
  seedPersonAccess(opts: {
    personId: string;
    placeId: string;
    accessType?: PersonAccessType;
    grantedByUserId?: string | null;
  }): Promise<PersonPlaceAccess>;
  seedPlaceSettings(opts: {
    placeId: string;
    acceptExternalBans?: boolean;
    acceptBansFromPlaceIds?: string[];
    sharePersons?: boolean;
    sharePersonsWithPlaceIds?: string[];
    acceptPersonsFromPlaceIds?: string[];
  }): Promise<PlaceSettings>;
  seedBan(opts: {
    personId: string;
    placeIds: string[];
    status?: BannedPlaceStatus;
    startingDate?: Date;
    endingDate?: Date | null;
    requiresApproval?: boolean;
    createdByUserId?: string | null;
  }): Promise<Banned>;
  ds: DataSource;
}

export function makeTestStore(ds: DataSource): TestStore {
  const places = ds.getRepository(Place);
  const users = ds.getRepository(User);
  const persons = ds.getRepository(Person);
  const ban = ds.getRepository(Banned);
  const bp = ds.getRepository(BannedPlace);
  const access = ds.getRepository(PersonPlaceAccess);
  const settings = ds.getRepository(PlaceSettings);

  let counter = 0;
  const uniq = () => `seed-${Date.now()}-${++counter}`;
  let nextIncident = Date.now() % 1_000_000; // start in a unique slot per process

  return {
    ds,
    async seedPlace(opts) {
      const row = places.create({
        name: opts?.name ?? `Place-${uniq()}`,
        city: opts?.city ?? 'Sydney',
        placeEmail: opts?.placeEmail ?? '',
      });
      return places.save(row);
    },
    async seedUser(opts) {
      const row = users.create({
        userName: opts.userName ?? `user-${uniq()}`,
        email: opts.email ?? undefined,
        passwordHash: '',
        supabaseUserId: `sb-${uniq()}`,
        role: opts.role,
        placeId: opts.placeId ?? null,
      } as Partial<User>);
      return users.save(row as User);
    },
    async seedPerson(opts) {
      const row = persons.create({
        name: opts?.name ?? `Person-${uniq()}`,
        lastName: opts?.lastName ?? 'Doe',
        nickname: opts?.nickname ?? '',
        gender: opts?.gender ?? ('Male' as any),
        imagenProfileUrl: opts?.imagenProfileUrl ?? [],
      } as Partial<Person>);
      return persons.save(row);
    },
    async seedPersonAccess(opts) {
      const row = access.create({
        personId: opts.personId,
        placeId: opts.placeId,
        accessType: opts.accessType ?? PersonAccessType.OWNER,
        grantedByUserId: opts.grantedByUserId ?? null,
      } as Partial<PersonPlaceAccess>);
      return access.save(row);
    },
    async seedPlaceSettings(opts) {
      const row = settings.create({
        placeId: opts.placeId,
        acceptExternalBans: opts.acceptExternalBans ?? false,
        acceptBansFromPlaceIds: opts.acceptBansFromPlaceIds ?? [],
        sharePersons: opts.sharePersons ?? false,
        sharePersonsWithPlaceIds: opts.sharePersonsWithPlaceIds ?? [],
        acceptPersonsFromPlaceIds: opts.acceptPersonsFromPlaceIds ?? [],
      } as Partial<PlaceSettings>);
      return settings.save(row);
    },
    async seedBan(opts) {
      // Banned does not expose `personId` as a declared property — TypeORM
      // only knows about it through the @JoinColumn on the Person relation.
      // Therefore repo.create() strips raw `personId` from the input. We
      // attach the relation via a stub Person object so the FK is persisted.
      const created = ban.create({
        person: { id: opts.personId } as any,
        createdBy: opts.createdByUserId
          ? ({ id: opts.createdByUserId } as any)
          : undefined,
        incidentNumber: ++nextIncident,
        startingDate: opts.startingDate ?? new Date('2026-01-01T00:00:00Z'),
        endingDate:
          opts.endingDate === null
            ? null
            : opts.endingDate ?? new Date('2099-01-01T00:00:00Z'),
        motive: [],
        policeNotified: false,
        requiresApproval: opts.requiresApproval ?? false,
        violationsCount: 0,
        violationDates: [],
      } as Partial<Banned>);
      // Inject the FK column directly too — TypeORM is sometimes picky.
      (created as any).personId = opts.personId;
      if (opts.createdByUserId) {
        (created as any).createdByUserId = opts.createdByUserId;
      }
      const saved = await ban.save(created);
      const bps = opts.placeIds.map((placeId) =>
        bp.create({
          bannedId: saved.id,
          placeId,
          status: opts.status ?? BannedPlaceStatus.APPROVED,
        } as Partial<BannedPlace>),
      );
      await bp.save(bps);
      return saved;
    },
  };
}
