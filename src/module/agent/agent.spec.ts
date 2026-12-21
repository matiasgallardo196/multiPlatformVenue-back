import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';

jest.mock('../../config/env.loader', () => ({ AGENT_SECRET: 'agent-secret' }));
jest.mock('../../config/supabase', () => ({ supabaseAdmin: null }));

import { Banned } from 'src/shared/entities/banned.entity';
import { BannedPlaceStatus } from 'src/shared/entities/bannedPlace.entity';
import { BanNoticeService } from '../banned/ban-notice.service';
import { BannedService } from '../banned/banned.service';
import { PersonService } from '../person/person.service';
import { UserRole } from '../user/user.entity';
import { UserService } from '../user/user.service';
import { AgentController } from './agent.controller';
import { AgentGuard } from './agent.guard';
import { AgentService } from './agent.service';

const royal = { id: 'royal', name: 'Royal', city: 'Moree' };
const post = { id: 'post', name: 'Post Office', city: 'Moree' };
const sydney = { id: 'syd', name: 'Sydney Bar', city: 'Sydney' };

const USERS: Record<string, any> = {
  '1': {
    id: 'staff',
    userName: 'staff',
    role: UserRole.STAFF,
    placeId: 'royal',
    place: royal,
  },
  '2': {
    id: 'manager',
    userName: 'manager',
    role: UserRole.MANAGER,
    placeId: 'royal',
    place: royal,
  },
  '3': {
    id: 'hm',
    userName: 'hm',
    role: UserRole.HEAD_MANAGER,
    placeId: 'royal',
    place: royal,
  },
  '4': {
    id: 'admin',
    userName: 'admin',
    role: UserRole.ADMIN,
    placeId: null,
    place: null,
  },
};

// UUIDs: los endpoints validan el formato
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const JOHN = uuid(1); // del Royal
const JANE = uuid(2); // solo de Sydney
const PEOPLE = [
  {
    id: JOHN,
    name: 'John',
    lastName: 'Smith',
    nickname: null,
    imagenProfileUrl: [
      'https://api.dicebear.com/7.x/initials/svg',
      'https://res.cloudinary.com/x/john.jpg',
    ],
  },
  {
    id: JANE,
    name: 'Jane',
    lastName: 'Smith',
    nickname: null,
    imagenProfileUrl: null,
  },
];
const ACCESS = [
  { personId: JOHN, placeId: 'royal' },
  { personId: JANE, placeId: 'syd' },
];

const DAY = 86_400_000;
const ban = (
  n: number,
  person: string,
  places: [any, BannedPlaceStatus][],
  from = -1,
  to = 30,
) =>
  Object.assign(new Banned(), {
    id: uuid(n),
    incidentNumber: n,
    motive: ['Violence'],
    noticeFileId: null,
    person: { id: person },
    startingDate: new Date(Date.now() + from * DAY),
    endingDate: new Date(Date.now() + to * DAY),
    bannedPlaces: places.map(([place, status]) => ({
      placeId: place.id,
      place,
      status,
    })),
  });
const { APPROVED, PENDING } = BannedPlaceStatus;
const makeBans = () => [
  ban(3, JOHN, [
    [post, APPROVED],
    [sydney, APPROVED],
  ]), // otro local, misma ciudad
  ban(4, JOHN, [[sydney, APPROVED]]), // solo otra ciudad
  ban(5, JOHN, [[royal, PENDING]]),
  ban(6, JOHN, [[royal, APPROVED]], -60, -30),
  ban(7, JANE, [[sydney, APPROVED]]),
];

describe('/agent', () => {
  let app: INestApplication;
  let personService: PersonService;
  let bannedService: BannedService;
  let notices: { downloadNotice: jest.Mock };
  let userService: any;

  beforeEach(async () => {
    const byId = async (id: string) =>
      Object.values(USERS).find((u) => u.id === id) ?? null;
    userService = {
      findById: jest.fn(byId),
      findByIdForAuth: jest.fn(byId),
      findByTelegramUserId: jest.fn(async (id: string) => USERS[id] ?? null),
      linkTelegram: jest.fn(async () => USERS['1']),
    };
    notices = { downloadNotice: jest.fn() };

    // Servicios reales con repositorios falsos: se prueba la visibilidad de la web
    const ids = (where: any) => where?.id?.value as string[] | undefined;
    personService = new PersonService(
      {
        find: async ({ where }: any) =>
          PEOPLE.filter((p) => !ids(where) || ids(where)!.includes(p.id)),
        findOne: async ({ where }: any) =>
          PEOPLE.find((p) => p.id === where.id) ?? null,
      } as any,
      {} as any,
      {
        find: async ({ where }: any) =>
          ACCESS.filter((a) =>
            where.personId
              ? a.personId === where.personId
              : a.placeId === where.placeId,
          ),
      } as any,
      { find: async () => [] } as any,
      {} as any,
      {} as any,
      userService,
    );
    const bannedRepo = {
      find: async ({ where }: any) =>
        makeBans().filter((b) => b.person.id === where.person.id),
      createQueryBuilder: () => {
        let personId: string;
        const qb: any = {
          leftJoinAndSelect: () => qb,
          orderBy: () => qb,
          where: (_: string, params: any) => {
            personId = params.personId;
            return qb;
          },
          getMany: async () =>
            makeBans().filter((b) => b.person.id === personId),
        };
        return qb;
      },
    };
    bannedService = new BannedService(
      bannedRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      userService,
      {} as any,
    );

    const module = await Test.createTestingModule({
      controllers: [AgentController],
      providers: [
        AgentGuard,
        AgentService,
        { provide: UserService, useValue: userService },
        { provide: PersonService, useValue: personService },
        { provide: BannedService, useValue: bannedService },
        { provide: BanNoticeService, useValue: notices },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  afterEach(() => app.close());

  const get = (url: string, telegramId?: string, secret = 'agent-secret') => {
    const req = request(app.getHttpServer())
      .get(url)
      .set('x-agent-secret', secret);
    return telegramId ? req.set('x-telegram-user-id', telegramId) : req;
  };

  describe('autenticación', () => {
    it('401 sin secreto o con uno incorrecto, sin buscar al usuario', async () => {
      await request(app.getHttpServer())
        .get('/agent/me')
        .set('x-telegram-user-id', '4')
        .expect(401);
      await get('/agent/me', '4', 'otro').expect(401);
      expect(userService.findByTelegramUserId).not.toHaveBeenCalled();
    });

    it('401 con código propio si el usuario no está vinculado', async () => {
      const res = await get('/agent/me', '999').expect(401);
      expect(res.body.code).toBe('TELEGRAM_USER_NOT_LINKED');
      await get('/agent/me').expect(401);
      await get('/agent/me', 'abc').expect(401);
    });

    it('me devuelve solo el perfil', async () => {
      const res = await get('/agent/me', '1').expect(200);
      expect(res.body).toEqual({
        userName: 'staff',
        role: 'staff',
        place: 'Royal',
      });
    });

    it('link exige el secreto pero no un usuario vinculado', async () => {
      const body = { telegramUserId: '55', phone: '61412345678' };
      const link = () =>
        request(app.getHttpServer()).post('/agent/link').send(body);
      await link().expect(401);
      await link().set('x-agent-secret', 'agent-secret').expect(200);
      expect(userService.linkTelegram).toHaveBeenCalledWith(
        '55',
        '61412345678',
      );
    });
  });

  describe('visibilidad por rol', () => {
    it.each(['1', '2', '3'])(
      'usuario %s: solo personas y bans de su alcance',
      async (tg) => {
        const { body } = await get('/agent/persons/search?q=smith', tg).expect(
          200,
        );
        expect(body.results.map((r: any) => r.id)).toEqual([JOHN]);
        expect(body.results[0]).toMatchObject({
          photoUrl: 'https://res.cloudinary.com/x/john.jpg',
          activeBan: true,
          pendingBan: true,
        });
        // No se filtran los locales de otra ciudad
        expect(body.results[0].activeBans).toEqual([
          expect.objectContaining({ id: uuid(3), places: ['Post Office'] }),
        ]);
        expect(JSON.stringify(body)).not.toContain('Sydney Bar');
        await get(`/agent/persons/${JANE}/bans`, tg).expect(403);
      },
    );

    it('admin ve todo', async () => {
      const { body } = await get('/agent/persons/search?q=smith', '4').expect(
        200,
      );
      expect(body.results.map((r: any) => r.id).sort()).toEqual([JOHN, JANE]);
      await get(`/agent/persons/${JANE}/bans`, '4').expect(200);
    });

    it.each(['1', '2', '3', '4'])(
      'usuario %s: los mismos bans que la web',
      async (tg) => {
        const web = await bannedService.findByPerson(JOHN, USERS[tg].id);
        const { body } = await get(`/agent/persons/${JOHN}/bans`, tg).expect(
          200,
        );
        expect(body.bans.map((b: any) => b.id)).toEqual(web.map((b) => b.id));
        expect(body.bans).toHaveLength(tg === '4' ? 4 : 3);
      },
    );

    it('informa el estado de cada ban', async () => {
      const { body } = await get(`/agent/persons/${JOHN}/bans`, '1').expect(
        200,
      );
      expect(body.bans.map((b: any) => b.status)).toEqual([
        'active',
        'pending',
        'expired',
      ]);
      expect(body.bans[0].endingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(body.bans[0].hasNotice).toBe(false);
    });
  });

  it('busca aproximado y exige un texto', async () => {
    const { body } = await get(
      '/agent/persons/search?q=jhon%20smth',
      '1',
    ).expect(200);
    expect(body.results[0]).toMatchObject({ id: JOHN, match: 'similar' });
    // Sin estado: el bot no puede adelantarlo antes de confirmar quién es
    expect(Object.keys(body.results[0]).sort()).toEqual([
      'fullName',
      'id',
      'match',
      'nickname',
      'photoUrl',
    ]);
    await get('/agent/persons/search', '1').expect(400);
  });

  it('un usuario inexistente no accede a ninguna persona', async () => {
    await expect(personService.findSearchable('borrado')).resolves.toEqual([]);
  });

  describe('notice', () => {
    it('devuelve el PDF pidiéndolo como el usuario vinculado', async () => {
      notices.downloadNotice.mockResolvedValue({
        buffer: Buffer.from('%PDF'),
        fileName: 'n.pdf',
      });
      const res = await get(`/agent/bans/${uuid(3)}/notice`, '1').expect(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(notices.downloadNotice).toHaveBeenCalledWith(uuid(3), 'staff');
    });

    it('404 si todavía no hay notice', async () => {
      notices.downloadNotice.mockRejectedValue(
        new NotFoundException('no notice yet'),
      );
      await get(`/agent/bans/${uuid(5)}/notice`, '1').expect(404);
    });
  });
});
