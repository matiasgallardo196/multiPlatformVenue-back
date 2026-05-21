import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PlaceService } from './place.service';
import { Place } from 'src/shared/entities/place.entity';
import { UserService } from '../user/user.service';
import { UserRole } from '../user/user.entity';
import { TenantScopeService } from '../../shared/services/tenant-scope.service';

describe('PlaceService — multi-tenant isolation', () => {
  let service: PlaceService;
  let placeRepo: any;
  let userService: { findById: jest.Mock };
  let tenantScope: {
    getAccessiblePlaceIds: jest.Mock;
    canAccessPlace: jest.Mock;
    filterToAccessiblePlaces: jest.Mock;
  };

  beforeEach(async () => {
    placeRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    userService = { findById: jest.fn() };
    tenantScope = {
      getAccessiblePlaceIds: jest.fn(),
      canAccessPlace: jest.fn(),
      filterToAccessiblePlaces: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PlaceService,
        { provide: getRepositoryToken(Place), useValue: placeRepo },
        { provide: UserService, useValue: userService },
        { provide: TenantScopeService, useValue: tenantScope },
      ],
    }).compile();

    service = moduleRef.get(PlaceService);
  });

  describe('findAllSimple', () => {
    it('ADMIN sees every place (no scope filter)', async () => {
      userService.findById.mockResolvedValue({ id: 'a1', role: UserRole.ADMIN });
      tenantScope.getAccessiblePlaceIds.mockResolvedValue(null);
      placeRepo.find.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);

      const out = await service.findAllSimple('a1');
      expect(out).toHaveLength(2);
      const callArg = placeRepo.find.mock.calls[0][0];
      expect(callArg.where).toBeUndefined();
    });

    it('MANAGER sees only accessible places', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'p1',
      });
      tenantScope.getAccessiblePlaceIds.mockResolvedValue(['p1']);
      placeRepo.find.mockResolvedValue([{ id: 'p1' }]);

      const out = await service.findAllSimple('m1');
      expect(out).toEqual([{ id: 'p1' }]);
      const callArg = placeRepo.find.mock.calls[0][0];
      expect(callArg.where).toBeDefined();
    });

    it('returns [] when user has no accessible places', async () => {
      userService.findById.mockResolvedValue({
        id: 's1',
        role: UserRole.STAFF,
        placeId: null,
      });
      tenantScope.getAccessiblePlaceIds.mockResolvedValue([]);

      const out = await service.findAllSimple('s1');
      expect(out).toEqual([]);
      expect(placeRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('throws ForbiddenException when user cannot access the place', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'p1',
      });
      tenantScope.canAccessPlace.mockResolvedValue(false);

      await expect(service.findOne('pOther', 'm1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(placeRepo.findOne).not.toHaveBeenCalled();
    });

    it('returns the place when access is allowed', async () => {
      userService.findById.mockResolvedValue({
        id: 'm1',
        role: UserRole.MANAGER,
        placeId: 'p1',
      });
      tenantScope.canAccessPlace.mockResolvedValue(true);
      placeRepo.findOne.mockResolvedValue({ id: 'p1', name: 'Foo' });

      const out = await service.findOne('p1', 'm1');
      expect(out).toEqual({ id: 'p1', name: 'Foo' });
    });

    it('throws NotFoundException when user is allowed but place is gone', async () => {
      userService.findById.mockResolvedValue({
        id: 'a1',
        role: UserRole.ADMIN,
        placeId: null,
      });
      tenantScope.canAccessPlace.mockResolvedValue(true);
      placeRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('p404', 'a1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
