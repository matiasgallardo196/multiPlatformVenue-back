import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlaceSettings } from '../entities/placeSettings.entity';
import { Place } from '../entities/place.entity';
import { User, UserRole } from '../../module/user/user.entity';
import { isAdmin } from '../../module/auth/role-utils';

/**
 * Centralized helper for resolving the set of placeIds that a given user
 * is allowed to read.
 *
 * Source of truth:
 *  - ADMIN: full access (returns null sentinel meaning "no scoping needed").
 *  - Others: their own placeId, plus every place that has them listed in
 *    `sharePersonsWithPlaceIds` (inbound person sharing) or
 *    `acceptBansFromPlaceIds` (inbound ban routing), plus every place they
 *    themselves have listed in their own outbound settings (so the UI can
 *    render the configured connections).
 *  - Users without a placeId: empty set.
 */
@Injectable()
export class TenantScopeService {
  constructor(
    @InjectRepository(PlaceSettings)
    private readonly settingsRepository: Repository<PlaceSettings>,
    @InjectRepository(Place)
    private readonly placeRepository: Repository<Place>,
  ) {}

  /**
   * Returns the placeIds the user can read.
   * `null` is a sentinel that means "no scoping" (ADMIN).
   */
  async getAccessiblePlaceIds(user: User): Promise<string[] | null> {
    if (isAdmin(user.role)) return null;
    if (!user.placeId) return [];

    const ownPlaceId = user.placeId;

    // STAFF only ever sees their own local — no city directory, no sharing.
    // (The front does not even expose a Places tab to STAFF.) City-wide
    // discovery is a HEAD_MANAGER / MANAGER capability used to configure
    // sharing and pick ban targets.
    if (user.role === UserRole.STAFF) {
      return [ownPlaceId];
    }

    const accessible = new Set<string>([ownPlaceId]);

    // Same-city visibility (HEAD_MANAGER / MANAGER): the city is the natural
    // directory boundary for venues — managers can see the other locales in
    // their city to configure sharing / pick ban targets. Sharing settings
    // layer on top to extend visibility across cities.
    const ownCity = user.place?.city;
    if (ownCity) {
      const sameCity = await this.placeRepository.find({
        where: { city: ownCity },
        select: ['id'],
      });
      for (const p of sameCity) accessible.add(p.id);
    }

    // Own settings: needed for both outbound enumeration AND for verifying
    // inbound consent (we only honor inbound shares we have accepted).
    const own = await this.settingsRepository.findOne({ where: { placeId: ownPlaceId } });
    const ownAcceptPersons = new Set(own?.acceptPersonsFromPlaceIds || []);

    // Inbound: places that share something with us. Person shares require
    // BIDIRECTIONAL consent — the source listed us in sharePersonsWithPlaceIds
    // AND we listed the source in acceptPersonsFromPlaceIds. Ban shares only
    // require source consent (acceptBansFromPlaceIds lives on the source).
    const inbound = await this.settingsRepository
      .createQueryBuilder('s')
      .where(':ownPlaceId = ANY(s.sharePersonsWithPlaceIds)', { ownPlaceId })
      .orWhere(':ownPlaceId = ANY(s.acceptBansFromPlaceIds)', { ownPlaceId })
      .getMany();
    for (const s of inbound) {
      const offersPersons = (s.sharePersonsWithPlaceIds || []).includes(ownPlaceId);
      const offersBans = (s.acceptBansFromPlaceIds || []).includes(ownPlaceId);
      const personsAccepted = offersPersons && ownAcceptPersons.has(s.placeId);
      if (personsAccepted || offersBans) accessible.add(s.placeId);
    }

    // Outbound: places we share with (so the UI can list our own configuration).
    if (own) {
      for (const id of own.sharePersonsWithPlaceIds || []) accessible.add(id);
      for (const id of own.acceptBansFromPlaceIds || []) accessible.add(id);
      for (const id of own.acceptPersonsFromPlaceIds || []) accessible.add(id);
    }

    return Array.from(accessible);
  }

  /**
   * True if the user can read data scoped to `placeId`.
   */
  async canAccessPlace(user: User, placeId: string): Promise<boolean> {
    const ids = await this.getAccessiblePlaceIds(user);
    if (ids === null) return true; // ADMIN
    return ids.includes(placeId);
  }

  /**
   * Returns the subset of `placeIds` the user can read.
   * For ADMIN returns the input untouched.
   */
  async filterToAccessiblePlaces(user: User, placeIds: string[]): Promise<string[]> {
    const accessible = await this.getAccessiblePlaceIds(user);
    if (accessible === null) return [...placeIds];
    const set = new Set(accessible);
    return placeIds.filter((id) => set.has(id));
  }

  /**
   * Places the user may route bans into / query ban state for.
   *
   * This is intentionally NARROWER than getAccessiblePlaceIds: bans are
   * NOT visible city-wide. The scope is the user's own local plus every
   * venue that has opted in to accept bans from it
   * (acceptBansFromPlaceIds). `null` means ADMIN (no scoping).
   */
  async getBanTargetPlaceIds(user: User): Promise<string[] | null> {
    if (isAdmin(user.role)) return null;
    if (!user.placeId) return [];
    const ownPlaceId = user.placeId;
    const set = new Set<string>([ownPlaceId]);

    const accepting = await this.settingsRepository
      .createQueryBuilder('s')
      .where('s.acceptExternalBans = true')
      .andWhere(':ownPlaceId = ANY(s.acceptBansFromPlaceIds)', { ownPlaceId })
      .getMany();
    for (const s of accepting) set.add(s.placeId);

    return Array.from(set);
  }

  /**
   * Subset of `placeIds` the user may query ban state for.
   * For ADMIN returns the input untouched.
   */
  async filterToBanTargets(user: User, placeIds: string[]): Promise<string[]> {
    const allowed = await this.getBanTargetPlaceIds(user);
    if (allowed === null) return [...placeIds];
    const set = new Set(allowed);
    return placeIds.filter((id) => set.has(id));
  }
}
