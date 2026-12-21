import { Injectable, NotFoundException } from '@nestjs/common';
import { Banned } from 'src/shared/entities/banned.entity';
import { BannedPlaceStatus } from 'src/shared/entities/bannedPlace.entity';
import { BannedService } from '../banned/banned.service';
import { PersonService } from '../person/person.service';
import { User } from '../user/user.entity';
import { UserService } from '../user/user.service';
import { NameMatch, rankByName } from './name-match';

const MAX_RESULTS = 5;
const VENUE_TIME_ZONE = 'Australia/Sydney';

export type AgentBanStatus =
  | 'active'
  | 'pending'
  | 'upcoming'
  | 'expired'
  | 'rejected';

export interface AgentBan {
  id: string;
  incidentNumber: number;
  status: AgentBanStatus;
  startingDate: string | null;
  endingDate: string | null;
  motives: string[];
  places: { name: string | null; status: BannedPlaceStatus }[];
  hasNotice: boolean;
}

export interface AgentPersonResult {
  id: string;
  fullName: string;
  nickname: string | null;
  photoUrl: string | null;
  match: NameMatch;
  // Solo en coincidencias exactas: si el nombre es apenas parecido, primero hay
  // que confirmar quién es y recién después informar sus bans
  activeBan?: boolean;
  activeBans?: {
    id: string;
    until: string | null;
    places: (string | null)[];
  }[];
  pendingBan?: boolean;
}

/**
 * Respuestas para el agente de Telegram: compactas y siempre a través de los
 * servicios de la web, para heredar lo que cada usuario puede ver.
 */
@Injectable()
export class AgentService {
  constructor(
    private readonly userService: UserService,
    private readonly personService: PersonService,
    private readonly bannedService: BannedService,
  ) {}

  async link(telegramUserId: string, phone: string) {
    return this.toProfile(
      await this.userService.linkTelegram(telegramUserId, phone),
    );
  }

  async me(userId: string) {
    const user = await this.userService.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    return this.toProfile(user);
  }

  async searchPersons(
    query: string,
    userId: string,
  ): Promise<{ results: AgentPersonResult[]; hasMore: boolean }> {
    const people = await this.personService.findSearchable(userId);
    const matches = rankByName(people, query);

    const results = await Promise.all(
      matches.slice(0, MAX_RESULTS).map(async ({ person, match }) => {
        const result = {
          id: person.id,
          fullName: [person.name, person.lastName].filter(Boolean).join(' '),
          nickname: person.nickname ?? null,
          photoUrl: this.photoUrl(person.imagenProfileUrl),
          match,
        };
        if (match !== 'exact') return result;

        const bans = (
          await this.bannedService.findByPerson(person.id, userId)
        ).map((ban) => this.toAgentBan(ban));
        const active = bans.filter((ban) => ban.status === 'active');

        return {
          ...result,
          activeBan: active.length > 0,
          activeBans: active.map((ban) => ({
            id: ban.id,
            until: ban.endingDate,
            places: ban.places
              .filter((place) => place.status === BannedPlaceStatus.APPROVED)
              .map((place) => place.name),
          })),
          pendingBan: bans.some((ban) => ban.status === 'pending'),
        };
      }),
    );
    return { results, hasMore: matches.length > MAX_RESULTS };
  }

  async personBans(personId: string, userId: string) {
    // Valida existencia y acceso a la persona, igual que su perfil en la web
    const person = await this.personService.findOne(personId, userId);
    const bans = await this.bannedService.findByPerson(personId, userId);
    return {
      person: {
        id: person.id,
        fullName: [person.name, person.lastName].filter(Boolean).join(' '),
      },
      bans: bans.map((ban) => this.toAgentBan(ban)),
    };
  }

  private toProfile(user: User) {
    return {
      userName: user.userName,
      role: user.role,
      place: user.place?.name ?? null,
    };
  }

  private toAgentBan(ban: Banned): AgentBan {
    const places = ban.bannedPlaces ?? [];
    return {
      id: ban.id,
      incidentNumber: ban.incidentNumber,
      status: this.banStatus(ban),
      startingDate: this.toLocalDate(ban.startingDate),
      endingDate: this.toLocalDate(ban.endingDate),
      motives: ban.motive ?? [],
      places: places.map((bp) => ({
        name: bp.place?.name ?? null,
        status: bp.status,
      })),
      hasNotice: Boolean(ban.noticeFileId),
    };
  }

  private banStatus(ban: Banned): AgentBanStatus {
    const now = new Date();
    if (ban.endingDate && ban.endingDate <= now) return 'expired';

    const has = (status: BannedPlaceStatus) =>
      ban.bannedPlaces?.some((bp) => bp.status === status);
    if (has(BannedPlaceStatus.APPROVED)) {
      return ban.startingDate <= now ? 'active' : 'upcoming';
    }
    return has(BannedPlaceStatus.PENDING) ? 'pending' : 'rejected';
  }

  // Fecha en la zona de los locales: en UTC podría quedar un día antes
  private toLocalDate(date?: Date | null): string | null {
    return date
      ? new Intl.DateTimeFormat('en-CA', {
          timeZone: VENUE_TIME_ZONE,
        }).format(new Date(date))
      : null;
  }

  // Los avatares con iniciales son SVG de DiceBear y Telegram no los muestra
  private photoUrl(urls?: string[] | null): string | null {
    return urls?.find((url) => !url.includes('api.dicebear.com')) ?? null;
  }
}
