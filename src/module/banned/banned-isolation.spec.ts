import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { HttpService } from '@nestjs/axios';
import { ForbiddenException } from '@nestjs/common';
import { BannedService } from './banned.service';
import { Banned } from 'src/shared/entities/banned.entity';
import { Person } from 'src/shared/entities/person.entity';
import { BannedPlace } from 'src/shared/entities/bannedPlace.entity';
import { Place } from 'src/shared/entities/place.entity';
import { BannedHistory } from 'src/shared/entities/bannedHistory.entity';
import { PersonPlaceAccess } from 'src/shared/entities/personPlaceAccess.entity';
import { PlaceSettings } from 'src/shared/entities/placeSettings.entity';
import { UserService } from '../user/user.service';
import { UserRole } from '../user/user.entity';
import { TenantScopeService } from '../../shared/services/tenant-scope.service';

function makeQb(stub: any = {}) {
  const qb: any = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
    getCount: jest.fn().mockResolvedValue(0),
    getRawMany: jest.fn().mockResolvedValue([]),
    getRawOne: jest.fn().mockResolvedValue(null),
    ...stub,
  };
  return qb;
}

describe('BannedService — multi-tenant isolation', () => {
  let service: BannedService;
  let bannedPlaceRepo: any;
  let userService: { findById: jest.Mock };
  let tenantScope: {
    filterToAccessiblePlaces: jest.Mock;
    filterToBanTargets: jest.Mock;
    getBanTargetPlaceIds: jest.Mock;
    canAccessPlace: jest.Mock;
    getAccessiblePlaceIds: jest.Mock;
  };
  let placeRepo: any;

  beforeEach(async () => {
    bannedPlaceRepo = { createQueryBuilder: jest.fn(), find: jest.fn(), save: jest.fn(), create: jest.fn() };
    placeRepo = { findOne: jest.fn() };
    userService = { findById: jest.fn() };
    tenantScope = {
      filterToAccessiblePlaces: jest.fn(),
      filterToBanTargets: jest.fn(),
      getBanTargetPlaceIds: jest.fn(),
      canAccessPlace: jest.fn(),
      getAccessiblePlaceIds: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BannedService,
        { provide: getRepositoryToken(Banned), useValue: { findOne: jest.fn() } },
        { provide: getRepositoryToken(Person), useValue: { findOne: jest.fn() } },
        { provide: getRepositoryToken(BannedPlace), useValue: bannedPlaceRepo },
        { provide: getRepositoryToken(Place), useValue: placeRepo },
        { provide: getRepositoryToken(BannedHistory), useValue: { save: jest.fn(), create: jest.fn() } },
        { provide: getRepositoryToken(PersonPlaceAccess), useValue: { find: jest.fn(), save: jest.fn(), create: jest.fn() } },
        { provide: getRepositoryToken(PlaceSettings), useValue: { findOne: jest.fn() } },
        { provide: UserService, useValue: userService },
        { provide: HttpService, useValue: { post: jest.fn() } },
        { provide: TenantScopeService, useValue: tenantScope },
      ],
    }).compile();

    service = moduleRef.get(BannedService);
  });

  describe('checkActiveBansByPersonAndPlaces', () => {
    it('drops placeIds the user cannot access (cross-tenant query attempt)', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'pA',
      });
      // Manager from pA asking about pA + pB; only pA is allowed.
      tenantScope.filterToBanTargets.mockResolvedValue(['pA']);

      const queriedPlaceIds: string[][] = [];
      bannedPlaceRepo.createQueryBuilder.mockImplementation(() =>
        makeQb({
          andWhere: jest.fn().mockImplementation(function (clause: string, params: any) {
            if (params?.placeIds) queriedPlaceIds.push(params.placeIds);
            return this;
          }),
          getMany: jest.fn().mockResolvedValue([]),
        }),
      );

      await service.checkActiveBansByPersonAndPlaces('person1', ['pA', 'pB'], 'm1');

      expect(tenantScope.filterToBanTargets).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'm1' }),
        ['pA', 'pB'],
      );
      // Inner query must never have received pB.
      const merged = queriedPlaceIds.flat();
      expect(merged).not.toContain('pB');
    });

    it('returns empty when none of the requested placeIds are accessible', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'pA',
      });
      tenantScope.filterToBanTargets.mockResolvedValue([]);

      const result = await service.checkActiveBansByPersonAndPlaces(
        'person1',
        ['pZ'],
        'm1',
      );

      expect(result.activeBans).toEqual([]);
      expect(bannedPlaceRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('importBansFromPlace', () => {
    it('rejects non-ADMIN callers with ForbiddenException', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'pA',
      });

      await expect(
        service.importBansFromPlace(
          { sourcePlaceId: 'pA', targetPlaceId: 'pB' } as any,
          'm1',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects HEAD_MANAGER callers with ForbiddenException', async () => {
      userService.findById.mockResolvedValue({
        id: 'h1',
        role: UserRole.HEAD_MANAGER,
        placeId: 'pA',
      });

      await expect(
        service.importBansFromPlace(
          { sourcePlaceId: 'pA', targetPlaceId: 'pB' } as any,
          'h1',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects ADMIN cross-org import without consent and without allowCrossOrg', async () => {
      userService.findById.mockResolvedValue({
        id: 'a1',
        role: UserRole.ADMIN,
      });
      placeRepo.findOne
        .mockResolvedValueOnce({ id: 'pA' })
        .mockResolvedValueOnce({ id: 'pB' });
      // Need the placeSettings repo mock that the service uses.
      const settingsRepo = (service as any).placeSettingsRepository;
      settingsRepo.findOne.mockResolvedValue(null);

      await expect(
        service.importBansFromPlace(
          { sourcePlaceId: 'pA', targetPlaceId: 'pB' } as any,
          'a1',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('accepts ADMIN cross-org import when target opted-in via PlaceSettings', async () => {
      userService.findById.mockResolvedValue({
        id: 'a1',
        role: UserRole.ADMIN,
      });
      placeRepo.findOne
        .mockResolvedValueOnce({ id: 'pA' })
        .mockResolvedValueOnce({ id: 'pB' });
      const settingsRepo = (service as any).placeSettingsRepository;
      settingsRepo.findOne.mockResolvedValue({
        placeId: 'pB',
        acceptExternalBans: true,
        acceptBansFromPlaceIds: ['pA'],
        sharePersons: false,
        sharePersonsWithPlaceIds: [],
      });
      // Source query returns empty so the early return short-circuits cleanly.
      bannedPlaceRepo.createQueryBuilder.mockReturnValue(makeQb());

      const result = await service.importBansFromPlace(
        { sourcePlaceId: 'pA', targetPlaceId: 'pB' } as any,
        'a1',
      );
      expect(result).toEqual({ imported: 0, skipped: 0, personsGranted: 0 });
    });

    it('accepts ADMIN cross-org import with explicit allowCrossOrg override', async () => {
      userService.findById.mockResolvedValue({
        id: 'a1',
        role: UserRole.ADMIN,
      });
      placeRepo.findOne
        .mockResolvedValueOnce({ id: 'pA' })
        .mockResolvedValueOnce({ id: 'pB' });
      const settingsRepo = (service as any).placeSettingsRepository;
      settingsRepo.findOne.mockResolvedValue(null);
      bannedPlaceRepo.createQueryBuilder.mockReturnValue(makeQb());

      const result = await service.importBansFromPlace(
        {
          sourcePlaceId: 'pA',
          targetPlaceId: 'pB',
          allowCrossOrg: true,
        } as any,
        'a1',
      );
      expect(result).toEqual({ imported: 0, skipped: 0, personsGranted: 0 });
    });
  });
});
