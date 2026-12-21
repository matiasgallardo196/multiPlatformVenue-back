import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { In, Repository } from 'typeorm';
import {
  BAN_MOTIVES,
  isOtherMotive,
  OTHER_MOTIVE,
  otherMotiveText,
} from '../../shared/ban-motives';
import { Banned } from '../../shared/entities/banned.entity';
import { BannedPlaceStatus } from '../../shared/entities/bannedPlace.entity';
import { BanDraft, BanDraftData } from '../../shared/entities/banDraft.entity';
import { Place } from '../../shared/entities/place.entity';
import { isAdmin } from '../auth/role-utils';
import { CreateBannedDto } from '../banned/dto/create-banned.dto';
import { BannedService } from '../banned/banned.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PersonService } from '../person/person.service';
import { UserService } from '../user/user.service';
import { summarizeDraft } from './ban-draft-summary';
import { BanDraftInputDto } from './dto/ban-draft.dto';

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PHOTOS = 5;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VENUE_TIME_ZONE = 'Australia/Sydney';
/** Solo para validar el ban antes de crear una persona nueva. */
const PLACEHOLDER_PERSON_ID = '00000000-0000-4000-8000-000000000000';
const CHANGE_ATTEMPTS = 5;

export interface DraftView {
  draftId: string;
  version: number;
  missing: string[];
  problems: string[];
  notes: string[];
  canConfirm: boolean;
  canAddPhotos: boolean;
  summary: string;
}

export interface DraftPhoto {
  buffer: Buffer;
  mimetype: string;
}

/**
 * Borradores de ban del bot. El modelo solo completa campos; lo que se
 * muestra y se guarda lo decide este servicio con las reglas de la web.
 */
@Injectable()
export class BanDraftService {
  constructor(
    @InjectRepository(BanDraft)
    private readonly drafts: Repository<BanDraft>,
    @InjectRepository(Banned)
    private readonly banned: Repository<Banned>,
    @InjectRepository(Place)
    private readonly places: Repository<Place>,
    private readonly bannedService: BannedService,
    private readonly personService: PersonService,
    private readonly userService: UserService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async options() {
    const places = await this.places.find({ order: { name: 'ASC' } });
    return {
      places: places.map(({ id, name, city }) => ({ id, name, city })),
      motives: BAN_MOTIVES.filter((m) => m !== OTHER_MOTIVE),
    };
  }

  /** Empieza un borrador nuevo; el abierto anterior se cancela. */
  async start(userId: string, input: BanDraftInputDto): Promise<DraftView> {
    const user = await this.userService.findById(userId);
    if (!user) throw new NotFoundException('User not found');

    const previous = await this.openDraft(userId);
    if (previous) {
      previous.status = 'cancelled';
      await this.drafts.save(previous);
    }

    // Mismos valores iniciales que el formulario de la web
    const data = this.merge(
      {
        startingDate: this.todayInVenues(),
        placeIds: user.placeId ? [user.placeId] : [],
      },
      input,
    );
    const draft = await this.drafts.save(
      this.drafts.create({
        createdByUserId: userId,
        channel: 'telegram',
        data,
        status: 'open',
        version: 1,
        bannedId: null,
        expiresAt: new Date(Date.now() + DRAFT_TTL_MS),
      }),
    );
    return this.view(draft, userId);
  }

  async updateCurrent(
    userId: string,
    input: BanDraftInputDto,
  ): Promise<DraftView> {
    const draft = await this.change(userId, null, (current) =>
      this.merge(current.data, input),
    );
    return this.view(draft, userId);
  }

  async current(userId: string): Promise<DraftView | null> {
    const draft = await this.openDraft(userId);
    return draft ? this.view(draft, userId) : null;
  }

  async addPhoto(
    userId: string,
    draftId: string,
    file?: DraftPhoto,
  ): Promise<DraftView> {
    const draft = await this.ownOpenDraft(userId, draftId);
    if (!file) throw new BadRequestException('Send a photo.');
    if (!PHOTO_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG or WebP photos.');
    }
    if ((draft.data.photoUrls?.length ?? 0) >= MAX_PHOTOS) {
      throw new BadRequestException(`Up to ${MAX_PHOTOS} photos.`);
    }
    if (
      draft.data.personId &&
      !(await this.personService.canEdit(draft.data.personId, userId))
    ) {
      throw new ForbiddenException(
        'Only the venue that created this person can add photos.',
      );
    }

    const url = await this.cloudinary.uploadImage(file);
    // Varias fotos llegan a la vez (un álbum): cada una se agrega sobre la última versión
    const updated = await this.change(userId, draftId, (current) => {
      const photoUrls = current.data.photoUrls ?? [];
      if (photoUrls.length >= MAX_PHOTOS) {
        throw new BadRequestException(`Up to ${MAX_PHOTOS} photos.`);
      }
      return { ...current.data, photoUrls: [...photoUrls, url] };
    });
    return this.view(updated, userId);
  }

  /** Solo lo llama el botón Confirm (rama de n8n sin IA). */
  async confirm(userId: string, draftId: string, version: number) {
    const draft = await this.drafts.findOne({
      where: { id: draftId, createdByUserId: userId },
    });
    if (!draft) throw new NotFoundException('Ban draft not found.');
    if (draft.status !== 'open')
      throw new ConflictException('This draft is no longer open.');
    if (draft.expiresAt.getTime() <= Date.now()) {
      draft.status = 'expired';
      await this.drafts.save(draft);
      throw new ConflictException('This draft expired. Please start again.');
    }
    if (draft.version !== version) {
      throw new ConflictException('The draft changed. Check the new summary.');
    }
    const view = await this.view(draft, userId);
    if (!view.canConfirm) throw new BadRequestException(view.summary);

    // Reserva el borrador: un segundo toque simultáneo ve otra versión y no crea nada
    const claimed = await this.drafts.update(
      { id: draft.id, status: 'open', version },
      { version: version + 1 },
    );
    if (!claimed.affected)
      throw new ConflictException('This draft is no longer open.');
    // Lo que se guarde durante la creación tiene que mantener la reserva
    draft.version = version + 1;

    try {
      return await this.createBan(draft, userId);
    } catch (error) {
      // El borrador sigue abierto con la misma versión para corregir y reintentar
      await this.drafts.update(
        { id: draft.id, version: version + 1 },
        { version },
      );
      throw error;
    }
  }

  async cancel(userId: string, draftId: string) {
    const draft = await this.drafts.findOne({
      where: { id: draftId, createdByUserId: userId },
    });
    if (!draft) throw new NotFoundException('Ban draft not found.');
    if (draft.status !== 'open')
      throw new ConflictException('This draft is no longer open.');
    draft.status = 'cancelled';
    await this.drafts.save(draft);
    return { text: 'Ban draft cancelled. Nothing was saved.' };
  }

  private async createBan(draft: BanDraft, userId: string) {
    const data = draft.data;
    const photos = data.photoUrls ?? [];
    let personId = data.personId ?? data.createdPersonId ?? null;

    // Se valida antes de crear la persona, para no dejarla creada si el ban no es válido
    const toDto = (id: string) =>
      plainToInstance(CreateBannedDto, {
        personId: id,
        incidentNumber: data.incidentNumber,
        startingDate: data.startingDate,
        endingDate: data.endingDate,
        // Igual que la web: las otras razones son un motivo más, con su texto
        motive: [
          ...(data.motive ?? []),
          ...(data.otherReasons?.trim()
            ? [`${OTHER_MOTIVE}: ${data.otherReasons.trim()}`]
            : []),
        ],
        incidentReport: data.incidentReport,
        peopleInvolved: data.peopleInvolved ?? undefined,
        actionTaken: data.actionTaken ?? undefined,
        policeNotified: data.policeNotified,
        policeNotifiedDate: data.policeNotified
          ? data.policeNotifiedDate
          : undefined,
        policeNotifiedTime: data.policeNotified
          ? data.policeNotifiedTime
          : undefined,
        policeNotifiedEvent: data.policeNotified
          ? data.policeNotifiedEvent
          : undefined,
        placeIds: data.placeIds,
      });
    const errors = await validate(toDto(personId ?? PLACEHOLDER_PERSON_ID));
    if (errors.length) {
      throw new BadRequestException(
        errors.flatMap((e) => Object.values(e.constraints ?? {})).join('; '),
      );
    }

    if (!personId && data.newPerson) {
      const person = await this.personService.create(
        {
          name: data.newPerson.name,
          lastName: data.newPerson.lastName ?? undefined,
          nickname: data.newPerson.nickname ?? undefined,
          gender: data.newPerson.gender,
          ...(photos.length ? { imagenProfileUrl: photos } : {}),
        },
        userId,
        'telegram',
      );
      personId = person.id;
      // Se guarda ya: si el ban falla, el reintento no crea otra persona
      draft.data = { ...data, createdPersonId: person.id };
      await this.drafts.save(draft);
    }
    if (!personId) throw new BadRequestException('The draft has no person.');
    const dto = toDto(personId);

    const banned = await this.bannedService.create(dto, userId, 'telegram');

    let photosFailed = false;
    if (data.personId && photos.length) {
      try {
        const people = await this.personService.findSearchable(userId);
        const current =
          people.find((p) => p.id === data.personId)?.imagenProfileUrl ?? [];
        await this.personService.update(
          data.personId,
          { imagenProfileUrl: [...current, ...photos] },
          userId,
        );
      } catch {
        photosFailed = true;
      }
    }

    draft.status = 'confirmed';
    draft.bannedId = banned.id;
    await this.drafts.save(draft);

    const lines = [`Ban created, incident ${data.incidentNumber}.`];
    try {
      const saved = await this.bannedService.findOne(banned.id, userId);
      for (const bp of saved.bannedPlaces ?? []) {
        const status =
          bp.status === BannedPlaceStatus.APPROVED
            ? 'approved'
            : 'pending approval';
        lines.push(`${bp.place?.name ?? 'Venue'}: ${status}`);
      }
    } catch {
      // El ban ya está creado: el detalle por local es solo informativo
    }
    if (photosFailed)
      lines.push('The photos could not be added to the person.');
    return { bannedId: banned.id, text: lines.join('\n') };
  }

  private async view(draft: BanDraft, userId: string): Promise<DraftView> {
    const user = await this.userService.findById(userId);
    const data = draft.data;
    const extraProblems: string[] = [];
    // BannedService.create lo rechaza: el borrador lo avisa antes del Confirm
    if (user && !isAdmin(user.role) && !user.placeId) {
      extraProblems.push(
        'Your user has no venue assigned, so you cannot create bans.',
      );
    }

    let person: {
      fullName: string;
      nickname: string | null;
      isNew: boolean;
    } | null = null;
    const personId = data.personId ?? data.createdPersonId ?? null;
    if (data.personId) {
      const people = await this.personService.findSearchable(userId);
      const found = people.find((p) => p.id === data.personId);
      if (found) {
        person = {
          fullName: [found.name, found.lastName].filter(Boolean).join(' '),
          nickname: found.nickname ?? null,
          isNew: false,
        };
      } else {
        extraProblems.push('Person not found.');
      }
    } else if (data.newPerson) {
      person = {
        fullName: [data.newPerson.name, data.newPerson.lastName]
          .filter(Boolean)
          .join(' '),
        nickname: data.newPerson.nickname ?? null,
        isNew: true,
      };
    }

    const placeIds = data.placeIds ?? [];
    const found = placeIds.length
      ? await this.places.find({ where: { id: In(placeIds) } })
      : [];
    const places = placeIds
      .map((id) => found.find((p) => p.id === id))
      .filter((p): p is Place => !!p)
      .map(({ id, name }) => ({ id, name }));

    let activeBanPlaceNames: string[] = [];
    let blockingConflict: string | null = null;
    if (personId && person && places.length) {
      const { activeBans } =
        await this.bannedService.checkActiveBansByPersonAndPlaces(
          personId,
          places.map((p) => p.id),
        );
      activeBanPlaceNames = [...new Set(activeBans.map((b) => b.placeName))];
      // Mismas reglas con que BannedService.create rechaza todo el pedido
      if (user && isAdmin(user.role)) {
        if (activeBanPlaceNames.length) {
          blockingConflict = `Person already has an active ban in places: ${activeBanPlaceNames.join(', ')}. Please edit the existing ban to add other places.`;
        }
      } else if (user?.placeId) {
        const own = await this.bannedService.checkActiveBansByPersonAndPlaces(
          personId,
          [user.placeId],
        );
        if (own.activeBans.length) {
          blockingConflict =
            'Person already has an active ban in your place. Please edit the existing ban to add other places.';
        }
      }
    }

    const incidentNumberTaken =
      typeof data.incidentNumber === 'number' &&
      !!(await this.banned.findOne({
        where: { incidentNumber: data.incidentNumber },
      }));

    const summary = summarizeDraft({
      data,
      person,
      places,
      activeBanPlaceNames,
      blockingConflict,
      incidentNumberTaken,
    });
    const problems = [...extraProblems, ...summary.problems];
    const text = [
      summary.text,
      ...extraProblems.map((p) => `Problem: ${p}`),
    ].join('\n');

    const photoCount = data.photoUrls?.length ?? 0;
    const canAddPhotos =
      photoCount < MAX_PHOTOS &&
      (data.personId
        ? await this.personService.canEdit(data.personId, userId)
        : true);

    return {
      draftId: draft.id,
      version: draft.version,
      missing: summary.missing,
      problems,
      notes: summary.notes,
      canConfirm: summary.canConfirm && problems.length === 0,
      canAddPhotos,
      summary: text,
    };
  }

  /** Borrador abierto del usuario; uno vencido se marca al leerlo. */
  private async openDraft(userId: string): Promise<BanDraft | null> {
    const draft = await this.drafts.findOne({
      where: { createdByUserId: userId, status: 'open' },
    });
    if (!draft) return null;
    if (draft.expiresAt.getTime() <= Date.now()) {
      draft.status = 'expired';
      await this.drafts.save(draft);
      return null;
    }
    return draft;
  }

  private async ownOpenDraft(
    userId: string,
    draftId: string,
  ): Promise<BanDraft> {
    const draft = await this.openDraft(userId);
    if (!draft || draft.id !== draftId)
      throw new NotFoundException('No open ban draft.');
    return draft;
  }

  /**
   * Aplica un cambio sobre la última versión del borrador abierto. La escritura
   * exige la versión leída: si otro pedido la cambió antes, se vuelve a leer.
   */
  private async change(
    userId: string,
    draftId: string | null,
    apply: (draft: BanDraft) => BanDraftData,
  ): Promise<BanDraft> {
    for (let attempt = 0; attempt < CHANGE_ATTEMPTS; attempt++) {
      const draft = draftId
        ? await this.ownOpenDraft(userId, draftId)
        : await this.openDraft(userId);
      if (!draft) throw new NotFoundException('No open ban draft.');

      const data = apply(draft);
      const expiresAt = new Date(Date.now() + DRAFT_TTL_MS);
      const result = await this.drafts.update(
        { id: draft.id, status: 'open', version: draft.version },
        { data: data as any, version: draft.version + 1, expiresAt },
      );
      if (result.affected) {
        return { ...draft, data, version: draft.version + 1, expiresAt };
      }
    }
    throw new ConflictException(
      'The draft is being changed. Please try again.',
    );
  }

  /** undefined no cambia el campo; null lo borra. Persona existente y nueva se excluyen. */
  private merge(data: BanDraftData, input: BanDraftInputDto): BanDraftData {
    const next: Record<string, unknown> = { ...data };
    for (const [key, value] of Object.entries(input ?? {})) {
      if (value === undefined) continue;
      if (value === null) delete next[key];
      else
        next[key] =
          value instanceof Object && !Array.isArray(value)
            ? { ...value }
            : value;
    }
    if (input?.personId) delete next.newPerson;
    if (input?.newPerson) delete next.personId;
    // Una persona creada en un intento anterior ya no corresponde si cambió la persona
    if (input?.personId || input?.newPerson) delete next.createdPersonId;
    // "Other serious misconduct" no va en la lista: su texto va en otherReasons
    if (Array.isArray(next.motive)) {
      const motives = next.motive as string[];
      const otherText = motives.map(otherMotiveText).find(Boolean);
      if (otherText && !input?.otherReasons) next.otherReasons = otherText;
      next.motive = motives.filter((m) => !isOtherMotive(m));
    }
    return next as BanDraftData;
  }

  /** Fecha de hoy en los locales (YYYY-MM-DD). */
  private todayInVenues(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: VENUE_TIME_ZONE,
    }).format(new Date());
  }
}
