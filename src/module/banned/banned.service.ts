import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectRepository } from '@nestjs/typeorm';
import {
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { Banned } from 'src/shared/entities/banned.entity';
import { Person } from 'src/shared/entities/person.entity';
import { BannedPlace, BannedPlaceStatus } from 'src/shared/entities/bannedPlace.entity';
import { Place } from 'src/shared/entities/place.entity';
import { BannedHistory, BannedHistoryAction } from 'src/shared/entities/bannedHistory.entity';
import { PlaceSettings } from 'src/shared/entities/placeSettings.entity';
import { PersonPlaceAccess, PersonAccessType } from 'src/shared/entities/personPlaceAccess.entity';
import { CreateBannedDto } from './dto/create-banned.dto';
import { UpdateBannedDto } from './dto/update-banned.dto';
import { ImportBansDto, ImportBansFilter } from './dto/import-bans.dto';
import { UserService } from '../user/user.service';
import { BulkApproveDto } from './dto/bulk-approve.dto';
import { UserRole } from '../user/user.entity';
import { lastValueFrom } from 'rxjs';
import { BAN_NOTICE_WEBHOOK_URL } from '../../config/env.loader';
import { hasRoleOrAbove, isAdmin } from '../auth/role-utils';
import { TenantScopeService } from '../../shared/services/tenant-scope.service';
import { BannedSortOption, getSortOptionOrDefault } from './banned-sort.enum';

@Injectable()
export class BannedService {
  private readonly logger = new Logger(BannedService.name);
  private readonly webhookUrl = BAN_NOTICE_WEBHOOK_URL;

  constructor(
    @InjectRepository(Banned)
    private readonly bannedRepository: Repository<Banned>,
    @InjectRepository(Person)
    private readonly personRepository: Repository<Person>,
    @InjectRepository(BannedPlace)
    private readonly bannedPlaceRepository: Repository<BannedPlace>,
    @InjectRepository(Place)
    private readonly placeRepository: Repository<Place>,
    @InjectRepository(BannedHistory)
    private readonly bannedHistoryRepository: Repository<BannedHistory>,
    @InjectRepository(PersonPlaceAccess)
    private readonly personPlaceAccessRepository: Repository<PersonPlaceAccess>,
    @InjectRepository(PlaceSettings)
    private readonly placeSettingsRepository: Repository<PlaceSettings>,
    private readonly userService: UserService,
    private readonly httpService: HttpService,
    private readonly tenantScopeService: TenantScopeService,
  ) {}

  // isActive se expone desde la entidad con @Expose, no se persiste

  private computeHowLong(
    start?: Date | null,
    end?: Date | null,
  ): { years: string; months: string; days: string } | null {
    if (!start || !end) return null;
    const s = new Date(start);
    const e = new Date(end);
    if (e < s) return { years: '0', months: '0', days: '0' };

    let years = e.getFullYear() - s.getFullYear();
    let months = e.getMonth() - s.getMonth();
    let days = e.getDate() - s.getDate();

    if (days < 0) {
      // Tomar días del mes anterior
      const prevMonth = new Date(e.getFullYear(), e.getMonth(), 0);
      days += prevMonth.getDate();
      months -= 1;
    }
    if (months < 0) {
      months += 12;
      years -= 1;
    }
    return { years: String(years), months: String(months), days: String(days) };
  }

  private toIso(value?: Date | null): string | null {
    return value ? new Date(value).toISOString() : null;
  }

  private async buildBanWebhookPayload(
    bannedId: string,
  ): Promise<
    | {
        ban: any;
        person: any;
        createdBy: any;
        places: any[];
      }
    | null
  > {
    const banned = await this.bannedRepository.findOne({
      where: { id: bannedId },
      relations: [
        'person',
        'createdBy',
        'createdBy.place',
        'bannedPlaces',
        'bannedPlaces.place',
      ],
    });
    if (!banned) {
      this.logger.warn(`No se encontró el ban ${bannedId} para el webhook`);
      return null;
    }

    const violationDates =
      banned.violationDates?.map((date) => this.toIso(date)) ?? [];

    return {
      ban: {
        id: banned.id,
        incidentNumber: banned.incidentNumber,
        startingDate: this.toIso(banned.startingDate),
        endingDate: this.toIso(banned.endingDate),
        howlong: banned.howlong,
        motive: banned.motive,
        peopleInvolved: banned.peopleInvolved,
        incidentReport: banned.incidentReport,
        actionTaken: banned.actionTaken,
        policeNotified: banned.policeNotified,
        policeNotifiedDate: this.toIso(banned.policeNotifiedDate),
        policeNotifiedTime: banned.policeNotifiedTime,
        policeNotifiedEvent: banned.policeNotifiedEvent,
        createdByUserId: banned.createdByUserId,
        lastModifiedByUserId: banned.lastModifiedByUserId,
        requiresApproval: banned.requiresApproval,
        isActive: banned.isActive,
        violationsCount: banned.violationsCount,
        violationDates,
      },
      person: banned.person
        ? {
            id: banned.person.id,
            name: banned.person.name,
            lastName: banned.person.lastName,
            nickname: banned.person.nickname,
            gender: banned.person.gender,
            createdAt: this.toIso(banned.person.createdAt),
            updatedAt: this.toIso(banned.person.updatedAt),
          }
        : null,
      createdBy: banned.createdBy
        ? {
            id: banned.createdBy.id,
            userName: banned.createdBy.userName,
            email: banned.createdBy.email,
            role: banned.createdBy.role,
            placeId: banned.createdBy.placeId,
            place: banned.createdBy.place
              ? {
                  id: banned.createdBy.place.id,
                  name: banned.createdBy.place.name,
                  city: banned.createdBy.place.city,
                }
              : null,
          }
        : null,
      places:
        banned.bannedPlaces?.map((bp) => ({
          bannedId: bp.bannedId,
          placeId: bp.placeId,
          status: bp.status,
          approvedByUserId: bp.approvedByUserId,
          approvedAt: this.toIso(bp.approvedAt),
          rejectedByUserId: bp.rejectedByUserId,
          rejectedAt: this.toIso(bp.rejectedAt),
          place: bp.place
            ? {
                id: bp.place.id,
                name: bp.place.name,
                city: bp.place.city,
              }
            : null,
        })) ?? [],
    };
  }

  private async emitBanWebhook(
    bannedId: string,
    action: 'ban.created' | 'ban.approved',
    context: Record<string, unknown> = {},
  ): Promise<void> {
    if (!this.webhookUrl) {
      this.logger.warn(
        `Se omitió el webhook (${action}) para ban ${bannedId}: BAN_NOTICE_WEBHOOK_URL no está configurada`,
      );
      return;
    }

    try {
      const payload = await this.buildBanWebhookPayload(bannedId);
      if (!payload) {
        return;
      }

      const body = {
        action,
        occurredAt: new Date().toISOString(),
        ...context,
        ...payload,
      };

      await lastValueFrom(
        this.httpService.post(this.webhookUrl, body, {
          headers: { 'content-type': 'application/json' },
          timeout: 5000,
        }),
      );
    } catch (error: any) {
      const message =
        error?.response?.data?.message ?? error?.message ?? String(error);
      this.logger.error(
        `Error enviando webhook (${action}) para ban ${bannedId}: ${message}`,
      );
    }
  }

  /**
   * Verifica qué lugares tienen baneos activos para una persona (método público)
   * Un baneo es "activo" si: startingDate <= now AND (endingDate is NULL OR endingDate >= now)
   */
  async checkActiveBansByPersonAndPlaces(
    personId: string,
    placeIds: string[],
    userId: string,
  ): Promise<{
    personId: string;
    activeBans: Array<{
      placeId: string;
      placeName: string;
      bannedId: string;
      startingDate: Date;
      endingDate: Date | null;
      status: BannedPlaceStatus;
    }>;
  }> {
    const user = await this.userService.findById(userId);
    if (!user) throw new NotFoundException('User not found');

    // Tenant scoping: drop any placeId the caller is not allowed to query.
    // ADMIN passes through unchanged.
    const allowedPlaceIds = await this.tenantScopeService.filterToAccessiblePlaces(
      user,
      placeIds,
    );

    if (allowedPlaceIds.length === 0) {
      return { personId, activeBans: [] };
    }

    const { placesWithActiveBans } = await this.checkActiveBansForPlaces(
      personId,
      allowedPlaceIds,
    );
    return {
      personId,
      activeBans: placesWithActiveBans,
    };
  }

  /**
   * Verifica qué lugares tienen baneos activos para una persona (método privado interno)
   * Un baneo es "activo" si: startingDate <= now AND (endingDate is NULL OR endingDate >= now)
   * 
   * @param personId ID de la persona
   * @param placeIds Lista de IDs de lugares a verificar
   * @returns Información sobre lugares con baneos activos
   */
  private async checkActiveBansForPlaces(
    personId: string,
    placeIds: string[],
  ): Promise<{
    placesWithActiveBans: Array<{
      placeId: string;
      placeName: string;
      bannedId: string;
      startingDate: Date;
      endingDate: Date | null;
      status: BannedPlaceStatus;
    }>;
  }> {
    const now = new Date();
    
    // Buscar baneos activos de la persona en los lugares especificados
    const activeBannedPlaces = await this.bannedPlaceRepository
      .createQueryBuilder('bp')
      .leftJoinAndSelect('bp.banned', 'banned')
      .leftJoinAndSelect('bp.place', 'place')
      .where('banned.personId = :personId', { personId })
      .andWhere('bp.placeId IN (:...placeIds)', { placeIds })
      .andWhere('bp.status = :approvedStatus', { approvedStatus: BannedPlaceStatus.APPROVED })
      .andWhere('banned.startingDate <= :now', { now })
      .andWhere(
        '(banned.endingDate IS NULL OR banned.endingDate >= :now)',
        { now },
      )
      .getMany();

    const placesWithActiveBans = activeBannedPlaces.map((bp) => ({
      placeId: bp.placeId,
      placeName: bp.place?.name || bp.placeId,
      bannedId: bp.bannedId,
      startingDate: bp.banned.startingDate,
      endingDate: bp.banned.endingDate,
      status: bp.status,
    }));

    return { placesWithActiveBans };
  }

  async create(data: CreateBannedDto, userId: string): Promise<Banned> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que si es head-manager o manager (no ADMIN), tiene placeId
    if (
      !isAdmin(user.role) &&
      hasRoleOrAbove(user.role, UserRole.MANAGER) &&
      !user.placeId
    ) {
      throw new ForbiddenException('User must have a place assigned to create bans');
    }

    // Validar que todos los placeIds existen (placeIds es obligatorio)
    const places = await this.placeRepository.find({
      where: { id: In(data.placeIds) },
    });
    if (places.length !== data.placeIds.length) {
      throw new NotFoundException('Some places do not exist');
    }

    // Managers y head-managers pueden agregar cualquier place
    // La diferencia es que head-managers auto-aprueban su place, managers dejan todo pending

    const person = await this.personRepository.findOne({
      where: { id: data.personId },
    });
    if (!person) throw new NotFoundException('Person not found');

    // Regla: si ya existe un baneo ACTIVO en el local del usuario (A),
    // bloquear la creación de un nuevo baneo (aunque se quiera incluir B).
    // Debe editarse el baneo existente para agregar B.
    if (isAdmin(user.role)) {
      // ADMIN: verificar si hay bans activos en cualquiera de los places que intenta crear
      const now = new Date();
      const existingActiveBannedPlaces = await this.bannedPlaceRepository
        .createQueryBuilder('bp')
        .leftJoinAndSelect('bp.banned', 'b')
        .leftJoinAndSelect('bp.place', 'place')
        .where('b.personId = :personId', { personId: data.personId })
        .andWhere('bp.placeId IN (:...placeIds)', { placeIds: data.placeIds })
        .andWhere('bp.status = :approvedStatus', { approvedStatus: BannedPlaceStatus.APPROVED })
        .andWhere('b.startingDate <= :now', { now })
        .andWhere('(b.endingDate IS NULL OR b.endingDate >= :now)', { now })
        .getMany();

      if (existingActiveBannedPlaces.length > 0) {
        // Obtener los nombres únicos de los places con bans activos
        const placesWithBansSet = new Set<string>();
        existingActiveBannedPlaces.forEach(bp => {
          if (bp.place?.name) {
            placesWithBansSet.add(bp.place.name);
          } else if (bp.placeId) {
            placesWithBansSet.add(bp.placeId);
          }
        });
        const placesWithBans = Array.from(placesWithBansSet);
        throw new ConflictException(
          `Person already has an active ban in places: ${placesWithBans.join(', ')}. Please edit the existing ban to add other places.`,
        );
      }
    } else if (user.placeId) {
      // Otros roles: verificar solo su placeId (lógica actual)
      const now = new Date();
      const existingActiveFromUserPlace = await this.bannedRepository
        .createQueryBuilder('b')
        .leftJoin('b.bannedPlaces', 'bp')
        .where('b.personId = :personId', { personId: data.personId })
        .andWhere('bp.placeId = :placeId', { placeId: user.placeId })
        .andWhere('bp.status = :approvedStatus', { approvedStatus: BannedPlaceStatus.APPROVED })
        .andWhere('b.startingDate <= :now', { now })
        .andWhere('(b.endingDate IS NULL OR b.endingDate >= :now)', { now })
        .getOne();

      if (existingActiveFromUserPlace) {
        throw new ConflictException(
          'Person already has an active ban in your place. Please edit the existing ban to add other places.',
        );
      }
    }

    // Verificar lugares con baneos activos y filtrarlos
    const { placesWithActiveBans } = await this.checkActiveBansForPlaces(
      data.personId,
      data.placeIds,
    );
    
    const placesWithActiveBansIds = new Set(
      placesWithActiveBans.map((p) => p.placeId),
    );
    const availablePlaceIds = data.placeIds.filter(
      (id) => !placesWithActiveBansIds.has(id),
    );

    // Si todos los lugares tienen baneos activos, lanzar excepción
    if (availablePlaceIds.length === 0) {
      throw new ConflictException(
        `Esta persona ya tiene baneos activos en todos los lugares seleccionados: ${placesWithActiveBans.map((p) => p.placeName).join(', ')}`,
      );
    }

    // Filtrar places para solo incluir los disponibles
    const availablePlaces = places.filter((p) =>
      availablePlaceIds.includes(p.id),
    );

    const payload: Partial<Banned> = {
      incidentNumber: data.incidentNumber,
      startingDate: new Date(data.startingDate as any),
      motive: data.motive,
      peopleInvolved:
        data.peopleInvolved && data.peopleInvolved.trim().length > 0
          ? data.peopleInvolved.trim()
          : null,
      incidentReport:
        data.incidentReport && data.incidentReport.trim().length > 0
          ? data.incidentReport.trim()
          : null,
      actionTaken:
        data.actionTaken && data.actionTaken.trim().length > 0
          ? data.actionTaken.trim()
          : null,
      policeNotified: data.policeNotified ?? false,
      policeNotifiedDate:
        data.policeNotified && data.policeNotifiedDate
          ? new Date(data.policeNotifiedDate as any)
          : null,
      policeNotifiedTime:
        data.policeNotified && data.policeNotifiedTime
          ? data.policeNotifiedTime.trim()
          : null,
      policeNotifiedEvent:
        data.policeNotified && data.policeNotifiedEvent
          ? data.policeNotifiedEvent.trim()
          : null,
      person,
      endingDate: new Date(data.endingDate as any),
    };
    payload.howlong = this.computeHowLong(
      payload.startingDate,
      payload.endingDate ?? null,
    );
    payload.createdByUserId = userId;
    const banned = this.bannedRepository.create(payload);
    let saved: Banned;
    try {
      saved = await this.bannedRepository.save(banned);
    } catch (err: any) {
      // Unicidad de incidentNumber
      // Usa excepciones HTTP estándar de NestJS según la guía del proyecto
      if (err && (err.code === '23505' || /unique/i.test(String(err.message || '')))) {
        throw new ConflictException('Incident number already exists');
      }
      throw err;
    }

    // Crear relaciones con places (solo los disponibles, sin baneos activos)
    const now = new Date();
    
    // Determinar estado de aprobación según el rol del creador
    const links = availablePlaces.map((place) => {
      let status = BannedPlaceStatus.PENDING;
      let approvedByUserId: string | null = null;
      let approvedAt: Date | null = null;

      // ADMIN: auto-aprobar todos los places
      if (isAdmin(user.role)) {
        status = BannedPlaceStatus.APPROVED;
        approvedByUserId = userId;
        approvedAt = now;
      } else if (user.role === UserRole.HEAD_MANAGER && place.id === user.placeId) {
        // HEAD_MANAGER: solo su propio place queda aprobado automáticamente
        status = BannedPlaceStatus.APPROVED;
        approvedByUserId = userId;
        approvedAt = now;
      }
      // Para managers: todos los places quedan pending (incluido su propio place)

      return this.bannedPlaceRepository.create({
        bannedId: saved.id,
        placeId: place.id,
        banned: saved,
        place,
        status,
        approvedByUserId,
        approvedAt,
      });
    });
    await this.bannedPlaceRepository.save(links);

    // Registrar creación en historial
    await this.bannedHistoryRepository.save(
      this.bannedHistoryRepository.create({
        bannedId: saved.id,
        banned: saved,
        action: BannedHistoryAction.CREATED,
        performedByUserId: userId,
        details: {
          placeIds: availablePlaceIds, // Solo los lugares donde se creó el baneo
          filteredPlaceIds: Array.from(placesWithActiveBansIds), // Lugares filtrados por tener baneos activos
          originalPlaceIds: data.placeIds, // Todos los lugares que se intentaron agregar
          incidentNumber: data.incidentNumber,
          startingDate: data.startingDate,
          endingDate: data.endingDate,
        },
      }),
    );

    await this.emitBanWebhook(saved.id, 'ban.created', {
      triggeredByUserId: userId,
      placeIds: availablePlaceIds,
    });

    if (user.role === UserRole.HEAD_MANAGER) {
      const autoApprovedPlaceIds = links
        .filter((link) => link.status === BannedPlaceStatus.APPROVED)
        .map((link) => link.placeId);
      if (autoApprovedPlaceIds.length > 0) {
        await this.emitBanWebhook(saved.id, 'ban.approved', {
          triggeredByUserId: userId,
          placeIds: autoApprovedPlaceIds,
        });
      }
    }
    
    return saved;
  }

  async findAll(userId: string, sortBy?: string, placeId?: string, motives?: string[]): Promise<Banned[]> {
    // Get full user with place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Helper function to apply sorting with type safety
    const applySorting = (queryBuilder: SelectQueryBuilder<Banned>, sortBy?: string): void => {
      const sort = getSortOptionOrDefault(sortBy);
      switch (sort) {
        case BannedSortOption.VIOLATIONS_ASC:
          queryBuilder.orderBy('banned.violationsCount', 'ASC');
          break;
        case BannedSortOption.STARTING_DATE_DESC:
          queryBuilder.orderBy('banned.startingDate', 'DESC');
          break;
        case BannedSortOption.STARTING_DATE_ASC:
          queryBuilder.orderBy('banned.startingDate', 'ASC');
          break;
        case BannedSortOption.ENDING_DATE_DESC:
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'DESC');
          break;
        case BannedSortOption.ENDING_DATE_ASC:
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'ASC');
          break;
        case BannedSortOption.PERSON_NAME_ASC:
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'ASC');
          break;
        case BannedSortOption.PERSON_NAME_DESC:
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'DESC');
          break;
        case BannedSortOption.VIOLATIONS_DESC:
        default:
          queryBuilder.orderBy('banned.violationsCount', 'DESC');
          break;
      }
    };

    // Helper function to apply motive filter with type safety
    const applyMotiveFilter = (queryBuilder: SelectQueryBuilder<Banned>): void => {
      if (motives && motives.length > 0) {
        // Filter bans that have AT LEAST ONE of the selected motives
        // motive is a JSONB array, use ?| operator for overlap check
        queryBuilder.andWhere('banned.motive ?| ARRAY[:...motivesList]', { motivesList: motives });
      }
    };

    // ADMIN: sees all approved bans, can filter by placeId optionally
    if (isAdmin(user.role)) {
      const queryBuilder = this.bannedRepository
        .createQueryBuilder('banned')
        .leftJoinAndSelect('banned.person', 'person')
        .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
        .leftJoinAndSelect('bannedPlaces.place', 'place')
        .leftJoinAndSelect('banned.createdBy', 'createdBy');
      
      // If ADMIN specifies a placeId, filter using a separate join so all bannedPlaces are still loaded
      if (placeId) {
        queryBuilder.innerJoin(
          'banned.bannedPlaces',
          'filterBp',
          'filterBp.placeId = :placeId AND filterBp.status = :approvedStatus',
          { placeId, approvedStatus: BannedPlaceStatus.APPROVED },
        );
      }

      applyMotiveFilter(queryBuilder);
      applySorting(queryBuilder, sortBy);

      return queryBuilder.getMany()
        .then((bans) => {
          if (placeId) return bans;
          // Without placeId filter, show bans with at least one approved place
          return bans.filter((ban) =>
            ban.bannedPlaces?.some((bp) => bp.status === BannedPlaceStatus.APPROVED),
          );
        });
    }

    // STAFF: city-scoped, same as MANAGER/HEAD_MANAGER's default view.
    // The city is this domain's tenant boundary (see TenantScopeService and
    // findByPerson/getHistory which all city-scope), so STAFF must see every
    // approved ban in their city — not only their own place. The query param
    // is ignored for STAFF so they cannot pivot to an arbitrary place.
    if (user.role === UserRole.STAFF) {
      if (!user.place?.city) {
        return [];
      }

      const queryBuilder = this.bannedRepository
        .createQueryBuilder('banned')
        .leftJoinAndSelect('banned.person', 'person')
        .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
        .leftJoinAndSelect('bannedPlaces.place', 'place')
        .leftJoinAndSelect('banned.createdBy', 'createdBy')
        .innerJoin(
          'banned.bannedPlaces',
          'filterBp',
          'filterBp.status = :approvedStatus',
          { approvedStatus: BannedPlaceStatus.APPROVED },
        )
        .innerJoin('filterBp.place', 'filterPlace', 'filterPlace.city = :city', {
          city: user.place.city,
        });

      applyMotiveFilter(queryBuilder);
      applySorting(queryBuilder, sortBy);

      return queryBuilder.getMany();
    }

    // MANAGER / HEAD_MANAGER: can use placeId from query, or filter by city if not provided
    if (!user.place?.city) {
      return [];
    }

    // If placeId from query, filter using a separate join so all bannedPlaces are still loaded
    if (placeId) {
      const queryBuilder = this.bannedRepository
        .createQueryBuilder('banned')
        .leftJoinAndSelect('banned.person', 'person')
        .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
        .leftJoinAndSelect('bannedPlaces.place', 'place')
        .leftJoinAndSelect('banned.createdBy', 'createdBy')
        .innerJoin(
          'banned.bannedPlaces',
          'filterBp',
          'filterBp.placeId = :placeId AND filterBp.status = :approvedStatus',
          { placeId, approvedStatus: BannedPlaceStatus.APPROVED },
        );

      applyMotiveFilter(queryBuilder);
      applySorting(queryBuilder, sortBy);

      return queryBuilder.getMany();
    }

    // Without placeId: filter by city (original logic)
    const queryBuilder = this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoinAndSelect('banned.person', 'person')
      .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
      .leftJoinAndSelect('bannedPlaces.place', 'place')
      .leftJoinAndSelect('banned.createdBy', 'createdBy')
      .where('place.city = :city', { city: user.place.city })
      .andWhere('bannedPlaces.status = :approvedStatus', {
        approvedStatus: BannedPlaceStatus.APPROVED,
      });
    
    applyMotiveFilter(queryBuilder);
    applySorting(queryBuilder, sortBy);
    
    return queryBuilder.getMany()
      .then((bans) => {
        // Filter to ensure all places in that city are approved
        return bans.filter((ban) => {
          const placesInCity = ban.bannedPlaces?.filter(
            (bp) => bp.place?.city === user.place?.city,
          ) || [];
          if (placesInCity.length === 0) return false;
          return placesInCity.every(
            (bp) => bp.status === BannedPlaceStatus.APPROVED,
          );
        });
      });
  }

  async addViolation(bannedId: string, userId: string): Promise<Banned> {
    // Obtener usuario para validar permisos y alcance
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Solo managers y roles superiores pueden agregar violaciones
    if (!hasRoleOrAbove(user.role, UserRole.MANAGER)) {
      throw new ForbiddenException('Only managers and head-managers can add violations');
    }

    const banned = await this.bannedRepository.findOne({
      where: { id: bannedId },
      relations: ['bannedPlaces', 'bannedPlaces.place'],
    });
    if (!banned) throw new NotFoundException('Ban not found');

    // Si es manager/head-manager (no ADMIN), validar que tenga acceso por su place/city
    if (!isAdmin(user.role) && user.place?.city) {
      const hasAccess = banned.bannedPlaces?.some(
        (bp) => bp.place?.city === user.place?.city,
      );
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to this ban');
      }
    }

    // Incrementar contador y registrar fecha actual
    const now = new Date();
    banned.violationsCount = (banned.violationsCount ?? 0) + 1;
    const currentDates = Array.isArray((banned as any).violationDates)
      ? (banned as any).violationDates
      : [];
    banned.violationDates = [...currentDates, now];

    return this.bannedRepository.save(banned);
  }

  async findOne(id: string, userId: string): Promise<Banned> {
    const banned = await this.bannedRepository.findOne({
      where: { id },
      relations: ['person', 'bannedPlaces', 'bannedPlaces.place'],
    });
    if (!banned) throw new NotFoundException('Ban not found');

    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // ADMIN puede acceder a todos los bans
    // Otros roles: validar que el ban pertenece a su city
    if (!isAdmin(user.role)) {
      if (!user.place?.city) {
        throw new ForbiddenException('User must have a place assigned');
      }

      // Verificar que al menos un place del ban pertenece a la city del usuario
      const hasAccess = banned.bannedPlaces?.some(
        (bp) => bp.place?.city === user.place?.city,
      );
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to this ban');
      }
    }

    return banned;
  }

  async update(id: string, data: UpdateBannedDto, userId: string): Promise<Banned> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que si es head-manager o manager (no ADMIN), tiene placeId
    if (
      !isAdmin(user.role) &&
      hasRoleOrAbove(user.role, UserRole.MANAGER) &&
      !user.placeId
    ) {
      throw new ForbiddenException('User must have a place assigned to update bans');
    }

    // Obtener el ban con sus places y persona
    const banned = await this.bannedRepository.findOne({
      where: { id },
      relations: ['bannedPlaces', 'bannedPlaces.place', 'person'],
    });
    if (!banned) throw new NotFoundException('Ban not found');

    // Validar que el ban pertenece a un place del usuario (ADMIN puede acceder a todos)
    if (!isAdmin(user.role) && hasRoleOrAbove(user.role, UserRole.MANAGER)) {
      const hasAccess = banned.bannedPlaces?.some(
        (bp) => bp.placeId === user.placeId,
      );
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to update this ban');
      }
    }

    // Validar nuevos placeIds si se están actualizando
    if (data.placeIds && data.placeIds.length > 0) {
      const places = await this.placeRepository.find({
        where: { id: In(data.placeIds) },
      });
      if (places.length !== data.placeIds.length) {
        throw new NotFoundException('Some places do not exist');
      }

      // Managers y head-managers pueden agregar cualquier place
      // La diferencia es que head-managers auto-aprueban su place, managers dejan todo pending
    }
    
    // Handle optional string fields: convert empty strings to null
    const updateData = { ...data };
    if (updateData.peopleInvolved !== undefined) {
      updateData.peopleInvolved =
        updateData.peopleInvolved && updateData.peopleInvolved.trim().length > 0
          ? updateData.peopleInvolved.trim()
          : null;
    }
    if (updateData.incidentReport !== undefined) {
      updateData.incidentReport =
        updateData.incidentReport && updateData.incidentReport.trim().length > 0
          ? updateData.incidentReport.trim()
          : null;
    }
    if (updateData.actionTaken !== undefined) {
      updateData.actionTaken =
        updateData.actionTaken && updateData.actionTaken.trim().length > 0
          ? updateData.actionTaken.trim()
          : null;
    }

    // Verificar si se modificaron las fechas
    const datesChanged = 
      (updateData.startingDate !== undefined && 
       updateData.startingDate !== banned.startingDate?.toISOString()) ||
      (updateData.endingDate !== undefined && 
       updateData.endingDate !== banned.endingDate?.toISOString());

    // Handle police notified fields
    const policeNotifiedFields: Partial<Banned> = {};
    if (updateData.policeNotified !== undefined) {
      if (updateData.policeNotified === false) {
        // If set to false, clear all related fields
        policeNotifiedFields.policeNotifiedDate = null;
        policeNotifiedFields.policeNotifiedTime = null;
        policeNotifiedFields.policeNotifiedEvent = null;
        policeNotifiedFields.policeNotified = false;
      } else if (updateData.policeNotified === true) {
        // If set to true, process related fields
        policeNotifiedFields.policeNotified = true;
        if (updateData.policeNotifiedDate !== undefined) {
          policeNotifiedFields.policeNotifiedDate = updateData.policeNotifiedDate
            ? new Date(updateData.policeNotifiedDate as any)
            : null;
        }
        if (updateData.policeNotifiedTime !== undefined) {
          policeNotifiedFields.policeNotifiedTime =
            updateData.policeNotifiedTime &&
            updateData.policeNotifiedTime.trim().length > 0
              ? updateData.policeNotifiedTime.trim()
              : null;
        }
        if (updateData.policeNotifiedEvent !== undefined) {
          policeNotifiedFields.policeNotifiedEvent =
            updateData.policeNotifiedEvent &&
            updateData.policeNotifiedEvent.trim().length > 0
              ? updateData.policeNotifiedEvent.trim()
              : null;
        }
      }
    }
    
    // Remove police notified fields and placeIds from updateData to avoid type conflicts
    const { policeNotified, policeNotifiedDate, policeNotifiedTime, policeNotifiedEvent, placeIds, ...restUpdateData } = updateData;
    
    // Si se modificaron fechas, manejar aprobación
    const approvalFields: Partial<Banned> = {};
    if (datesChanged) {
      const oldDates = {
        startingDate: banned.startingDate?.toISOString(),
        endingDate: banned.endingDate?.toISOString(),
      };
      const newDates = {
        startingDate: updateData.startingDate || banned.startingDate?.toISOString(),
        endingDate: updateData.endingDate || banned.endingDate?.toISOString(),
      };

      if (isAdmin(user.role)) {
        // ADMIN: aprobar automáticamente todos los places
        await this.bannedPlaceRepository.update(
          { bannedId: id },
          { 
            status: BannedPlaceStatus.APPROVED, 
            approvedByUserId: userId, 
            approvedAt: new Date() 
          }
        );
      } else if (user.role === UserRole.MANAGER) {
        // Manager: requiere aprobación, todos los places vuelven a pending
        approvalFields.requiresApproval = true;
        // Actualizar todos los places existentes a pending
        await this.bannedPlaceRepository.update(
          { bannedId: id },
          { status: BannedPlaceStatus.PENDING, approvedByUserId: null, approvedAt: null }
        );
        
        // Registrar cambio de fechas en historial
        await this.bannedHistoryRepository.save(
          this.bannedHistoryRepository.create({
            bannedId: id,
            banned: banned,
            action: BannedHistoryAction.DATES_CHANGED,
            performedByUserId: userId,
            details: { oldDates, newDates },
          }),
        );
      } else if (user.role === UserRole.HEAD_MANAGER && user.placeId) {
        // Head-manager: aprobar automáticamente sus places
        await this.bannedPlaceRepository.update(
          { bannedId: id, placeId: user.placeId },
          { 
            status: BannedPlaceStatus.APPROVED, 
            approvedByUserId: userId, 
            approvedAt: new Date() 
          }
        );
        // Otros places vuelven a pending si existen
        const allBannedPlaces = await this.bannedPlaceRepository.find({
          where: { bannedId: id },
        });
        const otherPlaces = allBannedPlaces.filter(bp => bp.placeId !== user.placeId);
        if (otherPlaces.length > 0) {
          await this.bannedPlaceRepository.update(
            { bannedId: id, placeId: In(otherPlaces.map(bp => bp.placeId)) },
            { status: BannedPlaceStatus.PENDING, approvedByUserId: null, approvedAt: null }
          );
        }
        
        // Registrar cambio de fechas en historial
        await this.bannedHistoryRepository.save(
          this.bannedHistoryRepository.create({
            bannedId: id,
            banned: banned,
            action: BannedHistoryAction.DATES_CHANGED,
            performedByUserId: userId,
            details: { oldDates, newDates },
          }),
        );
      }
    }
    
    Object.assign(banned, restUpdateData);
    Object.assign(banned, policeNotifiedFields);
    Object.assign(banned, approvalFields);
    banned.lastModifiedByUserId = userId;
    banned.howlong = this.computeHowLong(
      banned.startingDate,
      banned.endingDate,
    );
    const saved = await this.bannedRepository.save(banned);

    // Actualizar places si se proporcionaron placeIds
    if (placeIds !== undefined) {
      // Obtener places existentes
      const existingBannedPlaces = await this.bannedPlaceRepository.find({
        where: { bannedId: saved.id },
      });
      const existingPlaceIds = new Set(existingBannedPlaces.map(bp => bp.placeId));
      const newPlaceIds = new Set(placeIds);
      
      // Eliminar places que ya no están en la lista
      const toDelete = existingBannedPlaces.filter(bp => !newPlaceIds.has(bp.placeId));
      if (toDelete.length > 0) {
        // Registrar eliminación de places en historial
        for (const deletedPlace of toDelete) {
          await this.bannedHistoryRepository.save(
            this.bannedHistoryRepository.create({
              bannedId: saved.id,
              banned: saved,
              action: BannedHistoryAction.PLACE_REMOVED,
              performedByUserId: userId,
              placeId: deletedPlace.placeId,
            }),
          );
        }
        await this.bannedPlaceRepository.delete(
          toDelete.map(bp => ({ bannedId: bp.bannedId, placeId: bp.placeId }))
        );
      }
      
      // Crear nuevas relaciones para places que no existen
      const placesToAdd = placeIds.filter(id => !existingPlaceIds.has(id));
      if (placesToAdd.length > 0) {
        // Verificar que los nuevos places no tengan baneos activos
        const { placesWithActiveBans } = await this.checkActiveBansForPlaces(
          banned.person.id,
          placesToAdd,
        );
        
        const placesWithActiveBansIds = new Set(
          placesWithActiveBans.map((p) => p.placeId),
        );
        const availablePlaceIds = placesToAdd.filter(
          (id) => !placesWithActiveBansIds.has(id),
        );
        
        // Si todos los nuevos places tienen baneos activos, no agregar ninguno
        if (availablePlaceIds.length === 0) {
          // No agregar ningún place nuevo pero continuar con la actualización
          // Registrar en historial que se intentó agregar places con baneos activos
          await this.bannedHistoryRepository.save(
            this.bannedHistoryRepository.create({
              bannedId: saved.id,
              banned: saved,
              action: BannedHistoryAction.PLACE_ADDED,
              performedByUserId: userId,
              details: {
                attemptedPlaceIds: placesToAdd,
                reason: 'Todos los lugares tienen baneos activos que impiden agregarlos',
              },
            }),
          );
        } else {
          // Filtrar places para solo incluir los disponibles
          const places = await this.placeRepository.find({
            where: { id: In(availablePlaceIds) },
          });
          if (places.length !== availablePlaceIds.length) {
            throw new NotFoundException('Some places do not exist');
          }
          const now = new Date();
          const links = places.map((place) => {
          let status = BannedPlaceStatus.PENDING;
          let approvedByUserId: string | null = null;
          let approvedAt: Date | null = null;

          // ADMIN: aprobar automáticamente todos los places
          // Head-manager: aprobar automáticamente solo su propio place
          // Managers: todos los places quedan pending (incluido su propio place)
          if (isAdmin(user.role)) {
            status = BannedPlaceStatus.APPROVED;
            approvedByUserId = userId;
            approvedAt = now;
          } else if (user.role === UserRole.HEAD_MANAGER && place.id === user.placeId) {
            status = BannedPlaceStatus.APPROVED;
            approvedByUserId = userId;
            approvedAt = now;
          }

          return this.bannedPlaceRepository.create({
            bannedId: saved.id,
            placeId: place.id,
            banned: saved,
            place,
            status,
            approvedByUserId,
            approvedAt,
          });
        });
        await this.bannedPlaceRepository.save(links);

        // Registrar agregado de places en historial
        for (const link of links) {
          await this.bannedHistoryRepository.save(
            this.bannedHistoryRepository.create({
              bannedId: saved.id,
              banned: saved,
              action: BannedHistoryAction.PLACE_ADDED,
              performedByUserId: userId,
              placeId: link.placeId,
              details: {
                status: link.status,
                autoApproved: link.status === BannedPlaceStatus.APPROVED,
              },
            }),
          );
        }
        
        // Registrar lugares filtrados si los hubo
        const filteredPlaceIds = placesToAdd.filter(
          (id) => placesWithActiveBansIds.has(id),
        );
        if (filteredPlaceIds.length > 0) {
          await this.bannedHistoryRepository.save(
            this.bannedHistoryRepository.create({
              bannedId: saved.id,
              banned: saved,
              action: BannedHistoryAction.PLACE_ADDED,
              performedByUserId: userId,
              details: {
                filteredPlaceIds,
                reason: 'Lugares con baneos activos que no pudieron agregarse',
              },
            }),
          );
        }
      }
      }
    }

    // Registrar actualización general si hubo cambios (excepto fechas y places que ya se registraron)
    if (!datesChanged && placeIds === undefined && Object.keys(restUpdateData).length > 0) {
      await this.bannedHistoryRepository.save(
        this.bannedHistoryRepository.create({
          bannedId: saved.id,
          banned: saved,
          action: BannedHistoryAction.UPDATED,
          performedByUserId: userId,
          details: restUpdateData,
        }),
      );
    }

    return saved;
  }

  async remove(id: string, userId: string): Promise<void> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que si es head-manager o manager (no ADMIN), tiene placeId
    if (
      !isAdmin(user.role) &&
      hasRoleOrAbove(user.role, UserRole.MANAGER) &&
      !user.placeId
    ) {
      throw new ForbiddenException('User must have a place assigned to delete bans');
    }

    // Load with relations to ensure existence and provide clear message
    const banned = await this.bannedRepository.findOne({
      where: { id },
      relations: ['bannedPlaces', 'person', 'bannedPlaces.place'],
    });
    if (!banned) throw new NotFoundException('Ban not found');

    // Validar que el ban pertenece a un place del usuario (ADMIN puede acceder a todos)
    if (!isAdmin(user.role) && hasRoleOrAbove(user.role, UserRole.MANAGER)) {
      const hasAccess = banned.bannedPlaces?.some(
        (bp) => bp.placeId === user.placeId,
      );
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to delete this ban');
      }
    }

    // With onDelete: 'CASCADE' on BannedPlace.banned, we can allow delete and related bannedPlaces will be removed

    const result = await this.bannedRepository.delete(id);
    if (result.affected === 0) throw new NotFoundException('Ban not found');
  }

  async approvePlace(
    bannedId: string,
    placeId: string,
    approved: boolean,
    userId: string,
  ): Promise<Banned> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que es head-manager o superior
    if (!hasRoleOrAbove(user.role, UserRole.HEAD_MANAGER)) {
      throw new ForbiddenException('Only head-managers can approve/reject places');
    }

    // Validar que tiene placeId (ADMIN puede no tener placeId)
    if (!isAdmin(user.role) && !user.placeId) {
      throw new ForbiddenException('Head-manager must have a place assigned');
    }

    // Validar que el placeId corresponde al place del head-manager (ADMIN puede aprobar cualquier place)
    if (!isAdmin(user.role) && placeId !== user.placeId) {
      throw new ForbiddenException('You can only approve/reject places from your place');
    }

    // Obtener el ban y el BannedPlace
    const banned = await this.bannedRepository.findOne({
      where: { id: bannedId },
      relations: ['bannedPlaces', 'bannedPlaces.place'],
    });
    if (!banned) {
      throw new NotFoundException('Ban not found');
    }

    const bannedPlace = await this.bannedPlaceRepository.findOne({
      where: { bannedId, placeId },
    });
    if (!bannedPlace) {
      throw new NotFoundException('Place not found in this ban');
    }

    if (approved) {
      // Approve: update status
      bannedPlace.status = BannedPlaceStatus.APPROVED;
      bannedPlace.approvedByUserId = userId;
      bannedPlace.approvedAt = new Date();
      bannedPlace.rejectedByUserId = null;
      bannedPlace.rejectedAt = null;
      await this.bannedPlaceRepository.save(bannedPlace);

      // Create PersonPlaceAccess for this venue (if not already exists)
      const personId = banned.person?.id;
      if (personId) {
        const existingAccess = await this.personPlaceAccessRepository.findOne({
          where: { personId, placeId },
        });
        if (!existingAccess) {
          await this.personPlaceAccessRepository.save(
            this.personPlaceAccessRepository.create({
              personId,
              placeId,
              accessType: PersonAccessType.SHARED,
              grantedByUserId: userId,
            }),
          );
        }
      }

      // Record approval in history
      await this.bannedHistoryRepository.save(
        this.bannedHistoryRepository.create({
          bannedId,
          banned: banned,
          action: BannedHistoryAction.APPROVED,
          performedByUserId: userId,
          placeId: placeId,
        }),
      );

      await this.emitBanWebhook(banned.id, 'ban.approved', {
        triggeredByUserId: userId,
        placeIds: [placeId],
      });
    } else {
      // Rechazar: eliminar el place del ban
      await this.bannedPlaceRepository.delete({ bannedId, placeId });

      // Registrar rechazo en historial
      await this.bannedHistoryRepository.save(
        this.bannedHistoryRepository.create({
          bannedId,
          banned: banned,
          action: BannedHistoryAction.REJECTED,
          performedByUserId: userId,
          placeId: placeId,
        }),
      );

      return banned;
    }

    return banned;
  }

  async bulkApprovePlaces(
    userId: string,
    filters?: {
      createdBy?: string;
      gender?: 'Male' | 'Female';
      bannedIds?: string[];
      placeIds?: string[];
      maxBatchSize?: number;
    },
  ): Promise<{ approvedCount: number; failedCount: number; failures?: Array<{ id: string; reason: string }> }> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que es head-manager o superior
    if (!hasRoleOrAbove(user.role, UserRole.HEAD_MANAGER)) {
      throw new ForbiddenException('Only head-managers can bulk approve places');
    }

    // Validar que tiene placeId (ADMIN puede no tener placeId, pero debe especificar placeIds en filtro)
    if (!isAdmin(user.role) && !user.placeId) {
      throw new ForbiddenException('Head-manager must have a place assigned');
    }

    // ADMIN sin placeId debe especificar placeIds en el filtro
    if (isAdmin(user.role) && !user.placeId && (!filters?.placeIds || filters.placeIds.length === 0)) {
      throw new ForbiddenException('Admin must specify placeIds in the filter when creating bulk approvals');
    }

    // Determinar qué placeIds usar:
    // - Si ADMIN especifica placeIds en filtro, usar esos
    // - Si ADMIN tiene placeId, usar su placeId
    // - Para otros roles, usar su placeId
    const targetPlaceIds: string[] = isAdmin(user.role) && filters?.placeIds && filters.placeIds.length > 0
      ? filters.placeIds
      : user.placeId
        ? [user.placeId]
        : [];

    if (targetPlaceIds.length === 0) {
      throw new ForbiddenException('No placeIds specified for bulk approval');
    }

    const maxBatchSize = filters?.maxBatchSize || 500; // Límite de seguridad por defecto
    const failures: Array<{ id: string; reason: string }> = [];
    let approvedCount = 0;
    let failedCount = 0;

    // Usar transacción para asegurar atomicidad
    return await this.bannedRepository.manager.transaction(async (transactionalEntityManager) => {
      const now = new Date();
      let placesToUpdate: BannedPlace[] = [];
      const historyEntries: Array<{ bannedId: string; action: BannedHistoryAction; performedByUserId: string; placeId: string }> = [];

      // OPTIMIZACIÓN: Si hay bannedIds específicos, hacer query directa a BannedPlace (mucho más rápido)
      if (filters?.bannedIds && filters.bannedIds.length > 0) {
        // Query optimizada: trabajar directamente con BannedPlace sin cargar todas las relaciones de Banned
        const qb = transactionalEntityManager
          .getRepository(BannedPlace)
          .createQueryBuilder('bp')
          .innerJoin('bp.banned', 'banned')
          .where('bp.placeId IN (:...placeIds)', { placeIds: targetPlaceIds })
          .andWhere('bp.status = :pendingStatus', { pendingStatus: BannedPlaceStatus.PENDING })
          .andWhere('bp.bannedId IN (:...bannedIds)', { bannedIds: filters.bannedIds });

        // Solo aplicar filtros adicionales si son necesarios
        if (filters?.createdBy) {
          qb.andWhere('banned.createdByUserId = :createdBy', { createdBy: filters.createdBy });
        }

        if (filters?.gender) {
          qb.innerJoin('banned.person', 'person')
            .andWhere('person.gender = :gender', { gender: filters.gender });
        }

        // Limitar por seguridad
        placesToUpdate = await qb.take(maxBatchSize).getMany();
      } else {
        // Caso sin bannedIds: usar query con Banned (comportamiento original optimizado)
        const qb = transactionalEntityManager
          .getRepository(Banned)
          .createQueryBuilder('banned')
          .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
          .where('bannedPlaces.placeId IN (:...placeIds)', { placeIds: targetPlaceIds })
          .andWhere('bannedPlaces.status = :pendingStatus', {
            pendingStatus: BannedPlaceStatus.PENDING,
          });

        // Solo cargar person si se necesita para el filtro de gender
        if (filters?.gender) {
          qb.leftJoinAndSelect('banned.person', 'person');
          qb.andWhere('person.gender = :gender', { gender: filters.gender });
        }

        // Solo cargar createdBy si se usa en el filtro
        if (filters?.createdBy) {
          qb.leftJoinAndSelect('banned.createdBy', 'createdBy');
          qb.andWhere('banned.createdByUserId = :createdBy', { createdBy: filters.createdBy });
        }

        const bans = await qb.take(maxBatchSize).getMany();

        // Extraer solo los BannedPlace pendientes de los targetPlaceIds
        for (const banned of bans) {
          const pendingPlaces = banned.bannedPlaces?.filter(
            (bp) => targetPlaceIds.includes(bp.placeId) && bp.status === BannedPlaceStatus.PENDING,
          );
          if (pendingPlaces && pendingPlaces.length > 0) {
            placesToUpdate.push(...pendingPlaces);
          }
        }
      }

      // Preparar arrays para operaciones batch
      const bannedIdsToUpdate: string[] = [];
      for (const place of placesToUpdate) {
        try {
          bannedIdsToUpdate.push(place.bannedId);

          // Preparar entrada de historial (sin incluir el objeto banned completo)
          historyEntries.push({
            bannedId: place.bannedId,
            action: BannedHistoryAction.APPROVED,
            performedByUserId: userId,
            placeId: place.placeId, // Usar el placeId del place que se está aprobando
          });

          approvedCount++;
        } catch (error: any) {
          failedCount++;
          failures.push({
            id: place.bannedId,
            reason: error?.message || 'Unknown error',
          });
        }
      }

      // OPTIMIZACIÓN: UPDATE directo (mucho más rápido que save() con arrays grandes)
      if (bannedIdsToUpdate.length > 0) {
        await transactionalEntityManager
          .createQueryBuilder()
          .update(BannedPlace)
          .set({
            status: BannedPlaceStatus.APPROVED,
            approvedByUserId: userId,
            approvedAt: now,
            rejectedByUserId: null,
            rejectedAt: null,
          })
          .where('placeId IN (:...placeIds)', { placeIds: targetPlaceIds })
          .andWhere('status = :pendingStatus', { pendingStatus: BannedPlaceStatus.PENDING })
          .andWhere('bannedId IN (:...bannedIds)', { bannedIds: bannedIdsToUpdate })
          .execute();
      }

      // OPTIMIZACIÓN: INSERT directo para historial (más eficiente que save() con arrays)
      if (historyEntries.length > 0) {
        await transactionalEntityManager
          .createQueryBuilder()
          .insert()
          .into(BannedHistory)
          .values(historyEntries)
          .execute();
      }

      // VERIFICACIÓN: Asegurar que los cambios estén disponibles para lectura antes de retornar
      // Esto fuerza que la transacción se confirme completamente y los datos estén visibles
      // antes de que el método retorne, evitando problemas de consistencia en lecturas posteriores
      if (bannedIdsToUpdate.length > 0) {
        const verifiedCount = await transactionalEntityManager
          .getRepository(BannedPlace)
          .createQueryBuilder('bp')
          .where('bp.placeId IN (:...placeIds)', { placeIds: targetPlaceIds })
          .andWhere('bp.bannedId IN (:...bannedIds)', { bannedIds: bannedIdsToUpdate })
          .andWhere('bp.status = :approvedStatus', { approvedStatus: BannedPlaceStatus.APPROVED })
          .getCount();
        
        // Si la verificación falla, significa que los datos no están disponibles aún
        // Esto no debería pasar, pero es una validación de seguridad
        if (verifiedCount !== bannedIdsToUpdate.length) {
          // Log de advertencia pero no fallar la transacción
          console.warn(
            `[BulkApprove] Verificación de consistencia: esperados ${bannedIdsToUpdate.length} aprobados, encontrados ${verifiedCount}`
          );
        }
      }

      return { approvedCount, failedCount, failures: failures.length > 0 ? failures : undefined };
    });
  }

  async findPendingByManager(
    userId: string,
    sortBy?: string,
    options?: { page?: number; limit?: number; search?: string },
  ): Promise<{ items: Banned[]; total: number; page: number; limit: number; hasNext: boolean }> {
    // Optimización: solo obtener el rol del usuario, no toda la relación
    const user = await this.userService.findByIdForAuth(userId);
    
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Solo managers y roles superiores pueden ver bans pendientes
    if (!hasRoleOrAbove(user.role, UserRole.MANAGER)) {
      throw new ForbiddenException('Only managers can view pending bans');
    }

    // Función para aplicar sorting
    const applySorting = (queryBuilder: any, sortBy?: string) => {
      const sort = sortBy || 'violations-desc';
      switch (sort) {
        case 'violations-asc':
          queryBuilder.orderBy('banned.violationsCount', 'ASC');
          break;
        case 'starting-date-desc':
          queryBuilder.orderBy('banned.startingDate', 'DESC');
          break;
        case 'starting-date-asc':
          queryBuilder.orderBy('banned.startingDate', 'ASC');
          break;
        case 'ending-date-desc':
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'DESC');
          break;
        case 'ending-date-asc':
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'ASC');
          break;
        case 'person-name-asc':
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'ASC');
          break;
        case 'person-name-desc':
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'DESC');
          break;
        case 'violations-desc':
        default:
          queryBuilder.orderBy('banned.violationsCount', 'DESC');
          break;
      }
    };

    // Buscar bans creados por el manager que tengan al menos un place pendiente
    const qb = this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
      .leftJoinAndSelect('bannedPlaces.place', 'place')
      .leftJoinAndSelect('banned.person', 'person')
      .leftJoinAndSelect('banned.createdBy', 'createdBy')
      .where('banned.createdByUserId = :userId', { userId })
      .andWhere((qb) => {
        const subQuery = qb
          .subQuery()
          .select('1')
          .from('BannedPlaces', 'bp')
          .where('bp.bannedId = banned.id')
          .andWhere('bp.status = :pendingStatus', {
            pendingStatus: BannedPlaceStatus.PENDING,
          })
          .getQuery();
        return `EXISTS ${subQuery}`;
      });

    // Filtro de búsqueda por nombre, apellido, nickname o número de incidente
    if (options?.search && options.search.trim()) {
      const searchTerm = `%${options.search.trim().toLowerCase()}%`;
      const numSearch = options.search.trim().replace(/[^0-9]/g, '');
      if (numSearch.length > 0) {
        // Búsqueda por número de incidente
        qb.andWhere('CAST(banned.incidentNumber AS TEXT) LIKE :numSearch', { numSearch: `%${numSearch}%` });
      } else {
        // Búsqueda por nombre, apellido o nickname
        qb.andWhere(
          '(LOWER(person.name) LIKE :search OR LOWER(person.lastName) LIKE :search OR LOWER(person.nickname) LIKE :search)',
          { search: searchTerm }
        );
      }
    }

    applySorting(qb, sortBy);

    // Optimización: separar count de getMany para mejor performance
    // El count es más rápido sin los joins pesados de Select
    const countQb = this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoin('banned.person', 'person')
      .where('banned.createdByUserId = :userId', { userId })
      .andWhere((qb) => {
        const subQuery = qb
          .subQuery()
          .select('1')
          .from('BannedPlaces', 'bp')
          .where('bp.bannedId = banned.id')
          .andWhere('bp.status = :pendingStatus', {
            pendingStatus: BannedPlaceStatus.PENDING,
          })
          .getQuery();
        return `EXISTS ${subQuery}`;
      });

    // Aplicar filtros de búsqueda al count también
    if (options?.search && options.search.trim()) {
      const searchTerm = `%${options.search.trim().toLowerCase()}%`;
      const numSearch = options.search.trim().replace(/[^0-9]/g, '');
      if (numSearch.length > 0) {
        countQb.andWhere('CAST(banned.incidentNumber AS TEXT) LIKE :numSearch', { numSearch: `%${numSearch}%` });
      } else {
        countQb.andWhere(
          '(LOWER(person.name) LIKE :search OR LOWER(person.lastName) LIKE :search OR LOWER(person.nickname) LIKE :search)',
          { search: searchTerm }
        );
      }
    }

    const page = Math.max(1, options?.page || 1);
    const limit = Math.min(100, Math.max(1, options?.limit || 20));
    
    // Ejecutar count y query en paralelo para mejor performance
    const [total, items] = await Promise.all([
      countQb.getCount(),
      qb.skip((page - 1) * limit).take(limit).getMany(),
    ]);
    
    const hasNext = page * limit < total;

    return { items, total, page, limit, hasNext };
  }

  async findPendingApprovalsByHeadManager(
    userId: string,
    sortBy?: string,
    options?: { page?: number; limit?: number; search?: string },
  ): Promise<{ items: Banned[]; total: number; page: number; limit: number; hasNext: boolean }> {
    // Optimización: solo obtener rol y placeId del usuario, no toda la relación place
    const user = await this.userService.findByIdForAuth(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validar que es head-manager o superior
    if (!hasRoleOrAbove(user.role, UserRole.HEAD_MANAGER)) {
      throw new ForbiddenException('Only head-managers can view approval queue');
    }

    // Validar que tiene placeId (ADMIN puede no tener placeId)
    if (!isAdmin(user.role) && !user.placeId) {
      throw new ForbiddenException('Head-manager must have a place assigned');
    }

    // Función para aplicar sorting
    const applySorting = (queryBuilder: any, sortBy?: string) => {
      const sort = sortBy || 'violations-desc';
      switch (sort) {
        case 'violations-asc':
          queryBuilder.orderBy('banned.violationsCount', 'ASC');
          break;
        case 'starting-date-desc':
          queryBuilder.orderBy('banned.startingDate', 'DESC');
          break;
        case 'starting-date-asc':
          queryBuilder.orderBy('banned.startingDate', 'ASC');
          break;
        case 'ending-date-desc':
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'DESC');
          break;
        case 'ending-date-asc':
          queryBuilder.addOrderBy('CASE WHEN banned.endingDate IS NULL THEN 1 ELSE 0 END', 'ASC')
            .addOrderBy('banned.endingDate', 'ASC');
          break;
        case 'person-name-asc':
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'ASC');
          break;
        case 'person-name-desc':
          queryBuilder.orderBy('COALESCE(person.name, \'\') || \' \' || COALESCE(person.lastName, \'\') || \' \' || COALESCE(person.nickname, \'\')', 'DESC');
          break;
        case 'violations-desc':
        default:
          queryBuilder.orderBy('banned.violationsCount', 'DESC');
          break;
      }
    };

    // Buscar bans que tengan places pendientes
    // ADMIN: ve todas las aprobaciones pendientes
    // HEAD_MANAGER: ve solo las de su place
    const qb = this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
      .leftJoinAndSelect('bannedPlaces.place', 'place')
      .leftJoinAndSelect('banned.person', 'person')
      .leftJoinAndSelect('banned.createdBy', 'createdBy')
      .where('bannedPlaces.status = :pendingStatus', {
        pendingStatus: BannedPlaceStatus.PENDING,
      });

    // Si no es ADMIN, filtrar por placeId
    if (!isAdmin(user.role) && user.placeId) {
      qb.andWhere('bannedPlaces.placeId = :placeId', { placeId: user.placeId });
    }

    // Filtro de búsqueda por nombre, apellido, nickname o número de incidente
    if (options?.search && options.search.trim()) {
      const searchTerm = `%${options.search.trim().toLowerCase()}%`;
      const numSearch = options.search.trim().replace(/[^0-9]/g, '');
      if (numSearch.length > 0) {
        // Búsqueda por número de incidente
        qb.andWhere('CAST(banned.incidentNumber AS TEXT) LIKE :numSearch', { numSearch: `%${numSearch}%` });
      } else {
        // Búsqueda por nombre, apellido o nickname
        qb.andWhere(
          '(LOWER(person.name) LIKE :search OR LOWER(person.lastName) LIKE :search OR LOWER(person.nickname) LIKE :search)',
          { search: searchTerm }
        );
      }
    }

    applySorting(qb, sortBy);

    // Optimización: separar count de getMany para mejor performance
    // Usar EXISTS subquery similar a findPendingByManager para mejor performance
    const countQb = this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoin('banned.person', 'person')
      .andWhere((qb) => {
        const subQuery = qb
          .subQuery()
          .select('1')
          .from('BannedPlaces', 'bp')
          .where('bp.bannedId = banned.id')
          .andWhere('bp.status = :pendingStatus', {
            pendingStatus: BannedPlaceStatus.PENDING,
          });
        
        // Si no es ADMIN, agregar filtro de placeId al subquery
        if (!isAdmin(user.role) && user.placeId) {
          subQuery.andWhere('bp.placeId = :placeId', { placeId: user.placeId });
        }
        
        return `EXISTS ${subQuery.getQuery()}`;
      });

    // Aplicar filtros de búsqueda al count también
    if (options?.search && options.search.trim()) {
      const searchTerm = `%${options.search.trim().toLowerCase()}%`;
      const numSearch = options.search.trim().replace(/[^0-9]/g, '');
      if (numSearch.length > 0) {
        countQb.andWhere('CAST(banned.incidentNumber AS TEXT) LIKE :numSearch', { numSearch: `%${numSearch}%` });
      } else {
        countQb.andWhere(
          '(LOWER(person.name) LIKE :search OR LOWER(person.lastName) LIKE :search OR LOWER(person.nickname) LIKE :search)',
          { search: searchTerm }
        );
      }
    }

    const page = Math.max(1, options?.page || 1);
    const limit = Math.min(100, Math.max(1, options?.limit || 20));
    
    // Ejecutar count y query en paralelo para mejor performance
    const [total, items] = await Promise.all([
      countQb.getCount(),
      qb.skip((page - 1) * limit).take(limit).getMany(),
    ]);
    
    const hasNext = page * limit < total;

    return { items, total, page, limit, hasNext };
  }

  async getHistory(bannedId: string, userId: string): Promise<BannedHistory[]> {
    // Obtener usuario completo
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Verificar que el usuario tiene acceso al ban
    const banned = await this.bannedRepository.findOne({
      where: { id: bannedId },
      relations: ['bannedPlaces', 'bannedPlaces.place'],
    });
    if (!banned) {
      throw new NotFoundException('Ban not found');
    }

    // Validar acceso según rol (ADMIN puede acceder a todos)
    if (!isAdmin(user.role)) {
      if (!user.place?.city) {
        throw new ForbiddenException('User must have a place assigned');
      }

      // Verificar que al menos un place del ban pertenece a la city del usuario
      const hasAccess = banned.bannedPlaces?.some(
        (bp) => bp.place?.city === user.place?.city,
      );
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to this ban');
      }
    }

    // Retornar historial ordenado por fecha descendente
    return this.bannedHistoryRepository.find({
      where: { bannedId },
      relations: ['performedBy', 'place'],
      order: { performedAt: 'DESC' },
    });
  }

  async findByPerson(personId: string, userId: string): Promise<Banned[]> {
    // Obtener usuario completo con place
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // ADMIN puede ver todos los bans de la persona
    if (isAdmin(user.role)) {
      const list = await this.bannedRepository.find({
        where: { person: { id: personId } },
        relations: ['person', 'bannedPlaces', 'bannedPlaces.place'],
        order: { startingDate: 'DESC' },
      });
      return list;
    }

    // Otros roles: filtrar por city y mostrar bans que tienen al menos un place en su city
    if (!user.place?.city) {
      return [];
    }

    // Cargar todos los bans de la persona con todos sus bannedPlaces
    const list = await this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoinAndSelect('banned.person', 'person')
      .leftJoinAndSelect('banned.bannedPlaces', 'bannedPlaces')
      .leftJoinAndSelect('bannedPlaces.place', 'place')
      .where('person.id = :personId', { personId })
      .orderBy('banned.startingDate', 'DESC')
      .getMany();

    // Filtrar bans que tienen al menos un place en la city del usuario
    // Y filtrar los bannedPlaces para mostrar solo los de su city
    return list
      .filter((ban) => {
        // Verificar si el ban tiene al menos un place en la city del usuario
        return ban.bannedPlaces?.some(
          (bp) => bp.place?.city === user.place?.city,
        );
      })
      .map((ban) => {
        // Filtrar bannedPlaces para mostrar solo los de la city del usuario
        // Modificar el objeto existente para preservar el getter isActive
        ban.bannedPlaces = ban.bannedPlaces?.filter(
          (bp) => bp.place?.city === user.place?.city,
        ) || [];
        return ban;
      });
  }

  /**
   * Obtiene estadísticas del historial de baneos de una persona
   */
  async getBanHistoryStats(
    personId: string,
    userId: string,
  ): Promise<{
    personId: string;
    totalBans: number;
    activeBansCount: number;
    expiredBansCount: number;
    byPlace: Array<{
      placeId: string;
      placeName: string;
      totalBans: number;
      lastBanDate: Date | null;
    }>;
  }> {
    // Validate user authorization
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const now = new Date();
    
    // Obtener todos los baneos de la persona
    const allBans = await this.bannedRepository.find({
      where: { person: { id: personId } },
      relations: ['bannedPlaces', 'bannedPlaces.place'],
      order: { startingDate: 'DESC' },
    });

    // Filter bans based on user access (ADMIN sees all, others see only their city)
    const accessibleBans = isAdmin(user.role)
      ? allBans
      : allBans.filter((ban) => 
          ban.bannedPlaces?.some((bp) => bp.place?.city === user.place?.city)
        );

    // Contar baneos activos y expirados
    const activeBans = accessibleBans.filter((ban) => {
      if (!ban.startingDate) return false;
      return ban.startingDate <= now && (!ban.endingDate || ban.endingDate >= now);
    });
    const expiredBans = accessibleBans.filter((ban) => {
      if (!ban.startingDate) return false;
      return ban.endingDate && ban.endingDate < now;
    });

    // Obtener estadísticas por lugar (only for places user can access)
    const placeStatsMap = new Map<
      string,
      { placeId: string; placeName: string; totalBans: number; lastBanDate: Date | null }
    >();

    for (const ban of accessibleBans) {
      if (ban.bannedPlaces) {
        for (const bannedPlace of ban.bannedPlaces) {
          // Only include places the user has access to
          const hasAccess = isAdmin(user.role) || bannedPlace.place?.city === user.place?.city;
          if (bannedPlace.status === BannedPlaceStatus.APPROVED && hasAccess) {
            const placeId = bannedPlace.placeId;
            const placeName = bannedPlace.place?.name || placeId;
            
            if (!placeStatsMap.has(placeId)) {
              placeStatsMap.set(placeId, {
                placeId,
                placeName,
                totalBans: 0,
                lastBanDate: null,
              });
            }

            const stats = placeStatsMap.get(placeId)!;
            stats.totalBans++;
            if (!stats.lastBanDate || ban.startingDate > stats.lastBanDate) {
              stats.lastBanDate = ban.startingDate;
            }
          }
        }
      }
    }

    return {
      personId,
      totalBans: accessibleBans.length,
      activeBansCount: activeBans.length,
      expiredBansCount: expiredBans.length,
      byPlace: Array.from(placeStatsMap.values()),
    };
  }

  async isPersonBanned(
    personId: string,
    userId: string,
  ): Promise<{ personId: string; isBanned: boolean; activeCount: number }> {
    // Validate user authorization
    const user = await this.userService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const now = new Date();

    // ADMIN: can see all active bans
    if (isAdmin(user.role)) {
      const activeCount = await this.bannedRepository.count({
        where: [
          {
            person: { id: personId },
            startingDate: LessThanOrEqual(now),
            endingDate: IsNull(),
          },
          {
            person: { id: personId },
            startingDate: LessThanOrEqual(now),
            endingDate: MoreThanOrEqual(now),
          },
        ],
      });
      return { personId, isBanned: activeCount > 0, activeCount };
    }

    // Non-ADMIN: count only bans in their city
    if (!user.place?.city) {
      return { personId, isBanned: false, activeCount: 0 };
    }

    const activeBans = await this.bannedRepository
      .createQueryBuilder('banned')
      .leftJoin('banned.bannedPlaces', 'bp')
      .leftJoin('bp.place', 'place')
      .where('banned.personId = :personId', { personId })
      .andWhere('banned.startingDate <= :now', { now })
      .andWhere('(banned.endingDate IS NULL OR banned.endingDate >= :now)', { now })
      .andWhere('bp.status = :approvedStatus', { approvedStatus: BannedPlaceStatus.APPROVED })
      .andWhere('place.city = :city', { city: user.place.city })
      .getCount();

    return { personId, isBanned: activeBans > 0, activeCount: activeBans };
  }

  /**
   * Importa todos los baneos aprobados del Local A hacia el Local B como PENDING,
   * para que el HEAD_MANAGER de B los apruebe desde su cola de aprobación.
   *
   * - ADMIN: puede importar entre cualquier par de locales (targetPlaceId requerido en body)
   * - HEAD_MANAGER: solo puede importar hacia su propio local, y solo si
   *   PlaceSettings.acceptBansFromPlaceIds incluye el sourcePlaceId
   */
  async importBansFromPlace(
    dto: ImportBansDto,
    userId: string,
  ): Promise<{ imported: number; skipped: number; personsGranted: number }> {
    const user = await this.userService.findById(userId);
    if (!user) throw new NotFoundException('User not found');

    // Solo ADMIN puede importar baneos
    if (!isAdmin(user.role)) {
      throw new ForbiddenException('Only ADMIN can import bans');
    }
    if (!dto.targetPlaceId) {
      throw new BadRequestException('targetPlaceId is required');
    }
    const targetPlaceId = dto.targetPlaceId;

    if (dto.sourcePlaceId === targetPlaceId) {
      throw new BadRequestException('Source and target places must be different');
    }

    // Validar que ambos locales existen
    const [sourcePlace, targetPlace] = await Promise.all([
      this.placeRepository.findOne({ where: { id: dto.sourcePlaceId } }),
      this.placeRepository.findOne({ where: { id: targetPlaceId } }),
    ]);
    if (!sourcePlace) throw new NotFoundException('Source place not found');
    if (!targetPlace) throw new NotFoundException('Target place not found');

    // Cross-org guard: the target place must have explicitly opted in to
    // receive bans from the source via its PlaceSettings, OR the caller
    // must acknowledge the cross-org transfer with allowCrossOrg=true.
    // This prevents an ADMIN from silently merging two unrelated venues.
    const targetSettings = await this.placeSettingsRepository.findOne({
      where: { placeId: targetPlaceId },
    });
    const hasConsent =
      !!targetSettings &&
      targetSettings.acceptExternalBans === true &&
      (targetSettings.acceptBansFromPlaceIds || []).includes(dto.sourcePlaceId);
    if (!hasConsent && !dto.allowCrossOrg) {
      throw new ForbiddenException(
        'Target place has not opted in to accept bans from this source. ' +
          'Configure PlaceSettings.acceptBansFromPlaceIds for the target, ' +
          'or pass allowCrossOrg=true to override (cross-org import).',
      );
    }
    if (!hasConsent && dto.allowCrossOrg) {
      this.logger.warn(
        `Cross-org import override by ADMIN userId=${userId}: ` +
          `source=${dto.sourcePlaceId} -> target=${targetPlaceId}. ` +
          'No PlaceSettings consent present.',
      );
    }

    // Obtener BannedPlace aprobados del local origen
    const filter = dto.filter ?? ImportBansFilter.ACTIVE_ONLY;
    const query = this.bannedPlaceRepository
      .createQueryBuilder('bp')
      .innerJoinAndSelect('bp.banned', 'banned')
      .innerJoinAndSelect('banned.person', 'person')
      .where('bp.placeId = :sourcePlaceId', { sourcePlaceId: dto.sourcePlaceId })
      .andWhere('bp.status = :status', { status: BannedPlaceStatus.APPROVED });

    if (filter === ImportBansFilter.ACTIVE_ONLY) {
      const now = new Date();
      query
        .andWhere('banned.startingDate <= :now', { now })
        .andWhere('(banned.endingDate IS NULL OR banned.endingDate >= :now)', { now });
    }

    const sourceBannedPlaces = await query.getMany();

    if (sourceBannedPlaces.length === 0) {
      return { imported: 0, skipped: 0, personsGranted: 0 };
    }

    const bannedIdsFromSource = sourceBannedPlaces.map((bp) => bp.bannedId);

    // Detectar cuáles ya existen en el destino para no duplicar
    const existingInTarget = await this.bannedPlaceRepository.find({
      where: { bannedId: In(bannedIdsFromSource), placeId: targetPlaceId },
    });
    const existingBannedIds = new Set(existingInTarget.map((bp) => bp.bannedId));

    const toImport = sourceBannedPlaces.filter(
      (bp) => !existingBannedIds.has(bp.bannedId),
    );
    const skipped = sourceBannedPlaces.length - toImport.length;

    if (toImport.length === 0) {
      return { imported: 0, skipped, personsGranted: 0 };
    }

    const personIds = [...new Set(toImport.map((bp) => bp.banned.person.id))];

    // Detectar personas que aún no tienen acceso en el local destino
    const existingAccess = await this.personPlaceAccessRepository.find({
      where: { personId: In(personIds), placeId: targetPlaceId },
    });
    const existingAccessPersonIds = new Set(existingAccess.map((a) => a.personId));

    // Crear BannedPlace con status PENDING para el local destino
    const newBannedPlaces = toImport.map((bp) =>
      this.bannedPlaceRepository.create({
        bannedId: bp.bannedId,
        placeId: targetPlaceId,
        status: BannedPlaceStatus.PENDING,
      }),
    );
    await this.bannedPlaceRepository.save(newBannedPlaces);

    // Dar acceso SHARED a las personas que el local B aún no ve
    const newPersonIds = personIds.filter((id) => !existingAccessPersonIds.has(id));
    if (newPersonIds.length > 0) {
      const newAccesses = newPersonIds.map((personId) =>
        this.personPlaceAccessRepository.create({
          personId,
          placeId: targetPlaceId,
          accessType: PersonAccessType.SHARED,
          grantedByUserId: userId,
        }),
      );
      await this.personPlaceAccessRepository.save(newAccesses);
    }

    // Registrar en BannedHistory para auditoría
    const historyEntries = toImport.map((bp) =>
      this.bannedHistoryRepository.create({
        bannedId: bp.bannedId,
        action: BannedHistoryAction.PLACE_ADDED,
        performedByUserId: userId,
        placeId: targetPlaceId,
        details: {
          importedFrom: dto.sourcePlaceId,
          status: BannedPlaceStatus.PENDING,
        },
      }),
    );
    await this.bannedHistoryRepository.save(historyEntries);

    return {
      imported: toImport.length,
      skipped,
      personsGranted: newPersonIds.length,
    };
  }
}
