import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TenantScopeService } from './tenant-scope.service';
import { PlaceSettings } from '../entities/placeSettings.entity';
import { Place } from '../entities/place.entity';
import { User, UserRole } from '../../module/user/user.entity';

describe('TenantScopeService', () => {
  let service: TenantScopeService;
  let settingsRepo: any;
  let placeRepo: any;
  let qb: any;

  const baseUser = (overrides: Partial<User> = {}): User =>
    ({
      id: 'u1',
      userName: 'u1',
      email: null,
      passwordHash: '',
      supabaseUserId: 's1',
      role: UserRole.MANAGER,
      placeId: 'p1',
      place: { id: 'p1', city: 'FooCity' } as any,
      ...overrides,
    }) as User;

  beforeEach(async () => {
    qb = {
      where: jest.fn().mockReturnThis(),
      orWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    settingsRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      findOne: jest.fn().mockResolvedValue(null),
    };
    placeRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        TenantScopeService,
        { provide: getRepositoryToken(PlaceSettings), useValue: settingsRepo },
        { provide: getRepositoryToken(Place), useValue: placeRepo },
      ],
    }).compile();

    service = moduleRef.get(TenantScopeService);
  });

  it('returns null (no scoping) for ADMIN', async () => {
    const result = await service.getAccessiblePlaceIds(baseUser({ role: UserRole.ADMIN }));
    expect(result).toBeNull();
  });

  it('returns empty list for non-admin without a placeId', async () => {
    const result = await service.getAccessiblePlaceIds(
      baseUser({ placeId: null, place: null }),
    );
    expect(result).toEqual([]);
  });

  it('returns own placeId only when no sharing and no same-city peers exist', async () => {
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result).toEqual(['p1']);
  });

  it('STAFF sees ONLY its own place — no city directory, no sharing', async () => {
    // Even with same-city peers and inbound sharing present, STAFF is
    // restricted to its own local.
    placeRepo.find.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]);
    qb.getMany.mockResolvedValue([
      {
        placeId: 'p9',
        sharePersonsWithPlaceIds: ['p1'],
        acceptBansFromPlaceIds: ['p1'],
      } as unknown as PlaceSettings,
    ]);
    const result = await service.getAccessiblePlaceIds(
      baseUser({ role: UserRole.STAFF }),
    );
    expect(result).toEqual(['p1']);
    // STAFF must not even hit the city directory query.
    expect(placeRepo.find).not.toHaveBeenCalled();
  });

  it('includes every place in the same city (the natural tenant boundary)', async () => {
    placeRepo.find.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]);
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result?.sort()).toEqual(['p1', 'p2', 'p3']);
    expect(placeRepo.find).toHaveBeenCalledWith({
      where: { city: 'FooCity' },
      select: ['id'],
    });
  });

  it('includes inbound ban sharing (source acceptsBansFrom us)', async () => {
    qb.getMany.mockResolvedValue([
      {
        placeId: 'p2',
        sharePersonsWithPlaceIds: [],
        acceptBansFromPlaceIds: ['p1'],
      } as unknown as PlaceSettings,
    ]);
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result?.sort()).toEqual(['p1', 'p2']);
  });

  it('drops inbound person share when receiver has not accepted (consent missing)', async () => {
    qb.getMany.mockResolvedValue([
      {
        placeId: 'p2',
        sharePersonsWithPlaceIds: ['p1'], // source offers
        acceptBansFromPlaceIds: [],
      } as unknown as PlaceSettings,
    ]);
    settingsRepo.findOne.mockResolvedValue({
      placeId: 'p1',
      acceptPersonsFromPlaceIds: [], // receiver has NOT accepted
    } as unknown as PlaceSettings);
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result?.sort()).toEqual(['p1']);
  });

  it('includes inbound person share when both sides have consented', async () => {
    qb.getMany.mockResolvedValue([
      {
        placeId: 'p2',
        sharePersonsWithPlaceIds: ['p1'],
        acceptBansFromPlaceIds: [],
      } as unknown as PlaceSettings,
    ]);
    settingsRepo.findOne.mockResolvedValue({
      placeId: 'p1',
      acceptPersonsFromPlaceIds: ['p2'],
    } as unknown as PlaceSettings);
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result?.sort()).toEqual(['p1', 'p2']);
  });

  it('includes outbound sharing from own settings', async () => {
    settingsRepo.findOne.mockResolvedValue({
      placeId: 'p1',
      sharePersonsWithPlaceIds: ['p4'],
      acceptBansFromPlaceIds: ['p5'],
    } as PlaceSettings);
    const result = await service.getAccessiblePlaceIds(baseUser());
    expect(result?.sort()).toEqual(['p1', 'p4', 'p5']);
  });

  it('canAccessPlace returns true for ADMIN regardless of input', async () => {
    expect(
      await service.canAccessPlace(baseUser({ role: UserRole.ADMIN }), 'pXYZ'),
    ).toBe(true);
  });

  it('canAccessPlace rejects non-accessible places', async () => {
    expect(await service.canAccessPlace(baseUser(), 'p999')).toBe(false);
  });

  it('canAccessPlace accepts own place', async () => {
    expect(await service.canAccessPlace(baseUser(), 'p1')).toBe(true);
  });

  it('filterToAccessiblePlaces drops cross-tenant ids', async () => {
    qb.getMany.mockResolvedValue([
      {
        placeId: 'p2',
        sharePersonsWithPlaceIds: [],
        acceptBansFromPlaceIds: ['p1'],
      } as unknown as PlaceSettings,
    ]);
    const result = await service.filterToAccessiblePlaces(baseUser(), [
      'p1',
      'p2',
      'p999',
    ]);
    expect(result.sort()).toEqual(['p1', 'p2']);
  });

  it('filterToAccessiblePlaces passes through everything for ADMIN', async () => {
    const result = await service.filterToAccessiblePlaces(
      baseUser({ role: UserRole.ADMIN }),
      ['p1', 'p2', 'p999'],
    );
    expect(result.sort()).toEqual(['p1', 'p2', 'p999']);
  });
});
