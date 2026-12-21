import {
  ConflictException,
  ForbiddenException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';

jest.mock('../../config/env.loader', () => ({ AGENT_SECRET: 'agent-secret' }));
jest.mock('../../config/supabase', () => ({ supabaseAdmin: null }));

import { Banned } from 'src/shared/entities/banned.entity';
import { BannedPlaceStatus } from 'src/shared/entities/bannedPlace.entity';
import { BanDraft } from 'src/shared/entities/banDraft.entity';
import { Place } from 'src/shared/entities/place.entity';
import { BannedService } from '../banned/banned.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PersonService } from '../person/person.service';
import { UserRole } from '../user/user.entity';
import { UserService } from '../user/user.service';
import { AgentDraftsController } from './agent-drafts.controller';
import { AgentGuard } from './agent.guard';
import { BanDraftService } from './ban-draft.service';

const royal = {
  id: '00000000-0000-4000-8000-0000000000a1',
  name: 'Royal Hotel',
  city: 'Moree',
};
const amaroo = {
  id: '00000000-0000-4000-8000-0000000000a2',
  name: 'Amaroo Tavern',
  city: 'Moree',
};
const USERS: Record<string, any> = {
  '1': { id: 'staff', role: UserRole.STAFF, placeId: royal.id, place: royal },
  '2': {
    id: 'manager',
    role: UserRole.MANAGER,
    placeId: royal.id,
    place: royal,
  },
  '5': {
    id: 'manager2',
    role: UserRole.MANAGER,
    placeId: royal.id,
    place: royal,
  },
  '6': { id: 'noplace', role: UserRole.MANAGER, placeId: null, place: null },
};
const JOHN = '00000000-0000-4000-8000-000000000001';
const HIDDEN = '00000000-0000-4000-8000-000000000002';
const NEW_PERSON = '00000000-0000-4000-8000-000000000003';

/** Repositorio de borradores en memoria. */
function draftRepo() {
  const rows: BanDraft[] = [];
  let n = 0;
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  return {
    rows,
    create: (x: any) => ({ ...x }),
    save: jest.fn(async (x: any) => {
      if (!x.id) {
        n += 1;
        Object.assign(x, {
          id: `00000000-0000-4000-9000-00000000000${n}`,
          createdAt: new Date(),
        });
        rows.push({ ...x, data: JSON.parse(JSON.stringify(x.data)) });
      } else {
        const i = rows.findIndex((r) => r.id === x.id);
        rows[i] = { ...x, data: JSON.parse(JSON.stringify(x.data)) };
      }
      return x;
    }),
    findOne: jest.fn(async ({ where }: any) => {
      // Copia, como una base real: cambiar la fila no cambia lo ya leído
      const row = rows.find((r) => matches(r, where));
      return row
        ? { ...row, data: JSON.parse(JSON.stringify(row.data)) }
        : null;
    }),
    find: jest.fn(async ({ where }: any) =>
      rows.filter((r) => matches(r, where)),
    ),
    update: jest.fn(async (where: any, patch: any) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, patch));
      return { affected: hit.length };
    }),
  };
}

describe('Agent drafts', () => {
  let app: INestApplication;
  let drafts: ReturnType<typeof draftRepo>;
  let bannedService: any;
  let personService: any;
  let cloudinary: any;
  let bannedRepo: any;

  const as = (tg: string) => ({
    'x-agent-secret': 'agent-secret',
    'x-telegram-user-id': tg,
  });
  const post = (url: string, tg = '2') =>
    request(app.getHttpServer()).post(url).set(as(tg));
  const patch = (url: string, tg = '2') =>
    request(app.getHttpServer()).patch(url).set(as(tg));
  const get = (url: string, tg = '2') =>
    request(app.getHttpServer()).get(url).set(as(tg));

  const full = {
    personId: JOHN,
    incidentNumber: 77,
    endingDate: '2099-06-01',
    motive: ['Physical or verbal assault'],
    otherReasons: 'Punched a patron at the bar.',
    incidentReport: 'John Smith punched a patron at the bar.',
    policeNotified: false,
  };

  beforeEach(async () => {
    drafts = draftRepo();
    bannedService = {
      create: jest.fn(async () => ({ id: 'ban-1' })),
      checkActiveBansByPersonAndPlaces: jest.fn(async () => ({
        activeBans: [],
      })),
      findOne: jest.fn(async () => ({
        id: 'ban-1',
        incidentNumber: 77,
        bannedPlaces: [{ place: royal, status: BannedPlaceStatus.PENDING }],
      })),
    };
    personService = {
      findSearchable: jest.fn(async () => [
        {
          id: JOHN,
          name: 'John',
          lastName: 'Smith',
          nickname: null,
          imagenProfileUrl: ['https://old.jpg'],
        },
      ]),
      canEdit: jest.fn(async () => true),
      create: jest.fn(async (data: any) => ({ id: NEW_PERSON, ...data })),
      update: jest.fn(async () => ({})),
    };
    cloudinary = {
      uploadImage: jest.fn(async () => 'https://res.cloudinary.com/x/new.jpg'),
    };
    bannedRepo = { findOne: jest.fn(async () => null) };

    const module = await Test.createTestingModule({
      controllers: [AgentDraftsController],
      providers: [
        AgentGuard,
        BanDraftService,
        {
          provide: UserService,
          useValue: {
            findByTelegramUserId: async (tg: string) => USERS[tg] ?? null,
            findById: async (id: string) =>
              Object.values(USERS).find((u) => u.id === id) ?? null,
          },
        },
        { provide: BannedService, useValue: bannedService },
        { provide: PersonService, useValue: personService },
        { provide: CloudinaryService, useValue: cloudinary },
        { provide: getRepositoryToken(BanDraft), useValue: drafts },
        { provide: getRepositoryToken(Banned), useValue: bannedRepo },
        {
          provide: getRepositoryToken(Place),
          useValue: {
            find: jest.fn(async (opts?: any) => {
              const all = [royal, amaroo];
              const ids = opts?.where?.id?._value;
              return ids ? all.filter((p) => ids.includes(p.id)) : all;
            }),
          },
        },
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

  it('STAFF no puede crear borradores, pero puede consultar el actual', async () => {
    const res = await post('/agent/drafts', '1').send({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Your role cannot create bans.');
    const current = await get('/agent/drafts/current', '1');
    expect(current.status).toBe(200);
    expect(current.body).toEqual({});
  });

  it('ban-options devuelve locales y motivos', async () => {
    const res = await get('/agent/ban-options');
    expect(res.status).toBe(200);
    expect(res.body.places).toEqual(
      [royal, amaroo].map(({ id, name, city }) => ({ id, name, city })),
    );
    expect(res.body.motives).toContain('Theft or stealing');
    // Va en su propio campo (otherReasons), no en la lista
    expect(res.body.motives).not.toContain('Other serious misconduct');
    expect(res.body.motives).toHaveLength(13);
  });

  it('un borrador nuevo usa hoy y el local del usuario, y lista lo que falta', async () => {
    const res = await post('/agent/drafts').send({ personId: JOHN });
    expect(res.status).toBe(201);
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Sydney',
    }).format(new Date());
    expect(drafts.rows[0].data).toMatchObject({
      startingDate: today,
      placeIds: [royal.id],
    });
    expect(res.body).toMatchObject({
      version: 1,
      canConfirm: false,
      canAddPhotos: true,
    });
    expect(res.body.missing).toEqual([
      'incident number',
      'ban end date',
      'reasons',
      'other reasons (what happened)',
      'incident report',
      'whether police were notified',
    ]);
    expect(res.body.summary).toContain('Venues: Royal Hotel');

    await post('/agent/drafts').send({});
    expect(drafts.rows[0].status).toBe('cancelled');
    expect(drafts.rows[1].status).toBe('open');
  });

  it('PATCH current sube la versión; null borra un campo; persona no visible es un problema', async () => {
    await post('/agent/drafts').send({ ...full });
    const res = await patch('/agent/drafts/current').send({
      incidentNumber: null,
      personId: HIDDEN,
    });
    expect(res.body.version).toBe(2);
    expect(res.body.missing).toContain('incident number');
    expect(res.body.problems).toContain('Person not found.');

    const none = await patch('/agent/drafts/current', '5').send({
      incidentNumber: 1,
    });
    expect(none.status).toBe(404);
    expect(none.body.message).toBe('No open ban draft.');
  });

  it('rechaza campos que no son del borrador', async () => {
    const res = await post('/agent/drafts').send({ photoUrls: ['x'] });
    expect(res.status).toBe(400);
  });

  it('un borrador vencido ya no es el actual', async () => {
    await post('/agent/drafts').send({});
    drafts.rows[0].expiresAt = new Date(Date.now() - 1000);
    const res = await get('/agent/drafts/current');
    expect(res.body).toEqual({});
    expect(drafts.rows[0].status).toBe('expired');
  });

  describe('confirm', () => {
    const open = async (body: any = full) =>
      (await post('/agent/drafts').send(body)).body;

    it('con versión vieja, de otro usuario o incompleto no crea nada', async () => {
      const draft = await open();
      await patch('/agent/drafts/current').send({
        actionTaken: 'Removed from venue.',
      });
      const old = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 1,
      });
      expect(old.status).toBe(409);
      expect(old.body.message).toBe(
        'The draft changed. Check the new summary.',
      );

      const other = await post(
        `/agent/drafts/${draft.draftId}/confirm`,
        '5',
      ).send({ version: 2 });
      expect(other.status).toBe(404);

      await patch('/agent/drafts/current').send({ incidentReport: null });
      const incomplete = await post(
        `/agent/drafts/${draft.draftId}/confirm`,
      ).send({ version: 3 });
      expect(incomplete.status).toBe(400);
      expect(incomplete.body.message).toContain('BAN DRAFT');
      expect(bannedService.create).not.toHaveBeenCalled();
    });

    it('completo crea el ban por Telegram una sola vez', async () => {
      const draft = await open();
      const res = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 1,
      });
      expect(res.status).toBe(201);
      expect(res.body.bannedId).toBe('ban-1');
      expect(res.body.text).toContain('Royal Hotel: pending approval');
      expect(bannedService.create).toHaveBeenCalledTimes(1);
      const [dto, userId, channel] = bannedService.create.mock.calls[0];
      expect([userId, channel]).toEqual(['manager', 'telegram']);
      expect(dto).toMatchObject({
        personId: JOHN,
        incidentNumber: 77,
        placeIds: [royal.id],
      });
      expect(drafts.rows[0]).toMatchObject({
        status: 'confirmed',
        bannedId: 'ban-1',
      });

      const again = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 1,
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This draft is no longer open.');
      expect(bannedService.create).toHaveBeenCalledTimes(1);
    });

    it('persona nueva: se crea una sola vez aunque el ban falle y se reintente', async () => {
      const { personId, ...rest } = full;
      const draft = await open({
        ...rest,
        newPerson: { name: 'Bob', lastName: 'Lee', gender: 'Male' },
      });
      await post(`/agent/drafts/${draft.draftId}/photos`).attach(
        'photo',
        Buffer.from('img'),
        { filename: 'p.jpg', contentType: 'image/jpeg' },
      );
      bannedService.create.mockRejectedValueOnce(
        new ConflictException('Incident number already exists'),
      );

      const failed = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 2,
      });
      expect(failed.status).toBe(409);
      expect(failed.body.message).toBe('Incident number already exists');
      expect(drafts.rows[0]).toMatchObject({
        status: 'open',
        data: { createdPersonId: NEW_PERSON },
      });
      expect(personService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Bob',
          imagenProfileUrl: ['https://res.cloudinary.com/x/new.jpg'],
        }),
        'manager',
        'telegram',
      );

      const retry = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 2,
      });
      expect(retry.status).toBe(201);
      expect(personService.create).toHaveBeenCalledTimes(1);
      expect(bannedService.create.mock.calls[1][0].personId).toBe(NEW_PERSON);
    });

    it('persona existente: suma las fotos a las que ya tenía', async () => {
      const draft = await open();
      await post(`/agent/drafts/${draft.draftId}/photos`).attach(
        'photo',
        Buffer.from('img'),
        { filename: 'p.jpg', contentType: 'image/jpeg' },
      );
      await post(`/agent/drafts/${draft.draftId}/confirm`).send({ version: 2 });
      expect(personService.update).toHaveBeenCalledWith(
        JOHN,
        {
          imagenProfileUrl: [
            'https://old.jpg',
            'https://res.cloudinary.com/x/new.jpg',
          ],
        },
        'manager',
      );
    });

    it('si no puede sumar las fotos, el ban queda creado y lo avisa', async () => {
      const draft = await open();
      await post(`/agent/drafts/${draft.draftId}/photos`).attach(
        'photo',
        Buffer.from('img'),
        { filename: 'p.jpg', contentType: 'image/jpeg' },
      );
      personService.update.mockRejectedValueOnce(
        new ForbiddenException('nope'),
      );
      const res = await post(`/agent/drafts/${draft.draftId}/confirm`).send({
        version: 2,
      });
      expect(res.status).toBe(201);
      expect(res.body.text).toContain(
        'The photos could not be added to the person.',
      );
    });
  });

  describe('photos', () => {
    const photo = (draftId: string, type = 'image/jpeg', tg = '2') =>
      post(`/agent/drafts/${draftId}/photos`, tg).attach(
        'photo',
        Buffer.from('img'),
        { filename: 'p', contentType: type },
      );

    it('valida tipo, cantidad y permiso sobre la persona', async () => {
      const { draftId } = (await post('/agent/drafts').send({ personId: JOHN }))
        .body;
      expect((await photo(draftId, 'application/pdf')).status).toBe(400);

      for (let i = 0; i < 5; i++)
        expect((await photo(draftId)).status).toBe(201);
      const sixth = await photo(draftId);
      expect(sixth.status).toBe(400);
      expect(sixth.body.message).toBe('Up to 5 photos.');
      expect(drafts.rows[0].data.photoUrls).toHaveLength(5);
      expect(drafts.rows[0].version).toBe(6);

      const other = (await post('/agent/drafts', '5').send({ personId: JOHN }))
        .body;
      personService.canEdit.mockResolvedValue(false);
      const forbidden = await photo(other.draftId, 'image/jpeg', '5');
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.message).toBe(
        'Only the venue that created this person can add photos.',
      );
    });
  });

  it('cancel no guarda nada', async () => {
    const { draftId } = (await post('/agent/drafts').send(full)).body;
    const res = await post(`/agent/drafts/${draftId}/cancel`);
    expect(res.status).toBe(201);
    expect(res.body.text).toBe('Ban draft cancelled. Nothing was saved.');
    expect(drafts.rows[0].status).toBe('cancelled');
    expect(bannedService.create).not.toHaveBeenCalled();
  });

  it('un local donde ya tiene ban activo se avisa en el borrador', async () => {
    bannedService.checkActiveBansByPersonAndPlaces.mockImplementation(
      async (_p: string, ids: string[]) => ({
        activeBans: ids.includes(amaroo.id)
          ? [{ placeId: amaroo.id, placeName: amaroo.name }]
          : [],
      }),
    );
    const res = await post('/agent/drafts').send({
      ...full,
      placeIds: [royal.id, amaroo.id],
    });
    expect(res.body.notes).toEqual([
      'Amaroo Tavern: already banned there, it will not be added.',
    ]);
    expect(res.body.canConfirm).toBe(true);
  });

  it('ban activo en el propio local bloquea la confirmación', async () => {
    bannedService.checkActiveBansByPersonAndPlaces.mockResolvedValue({
      activeBans: [{ placeId: royal.id, placeName: royal.name }],
    });
    const res = await post('/agent/drafts').send(full);
    expect(res.body.canConfirm).toBe(false);
    expect(res.body.problems).toContain(
      'Person already has an active ban in your place. Please edit the existing ban to add other places.',
    );
  });

  it('número de incidente usado es un problema', async () => {
    bannedRepo.findOne.mockResolvedValue({ id: 'other' });
    const res = await post('/agent/drafts').send(full);
    expect(res.body.problems).toContain('Incident number 77 is already used.');
  });

  describe('arreglos de la revisión', () => {
    it('la reserva del confirm se mantiene mientras se crea el ban (persona nueva)', async () => {
      const { personId, ...rest } = full;
      const { draftId } = (
        await post('/agent/drafts').send({
          ...rest,
          newPerson: { name: 'Bob', gender: 'Male' },
        })
      ).body;
      let versionDuring = 0;
      bannedService.create.mockImplementationOnce(async () => {
        versionDuring = drafts.rows[0].version;
        return { id: 'ban-1' };
      });
      const res = await post(`/agent/drafts/${draftId}/confirm`).send({
        version: 1,
      });
      expect(res.status).toBe(201);
      expect(versionDuring).toBe(2);
      expect(drafts.rows[0].status).toBe('confirmed');
    });

    it('fotos que llegan a la vez se guardan todas', async () => {
      const { draftId } = (await post('/agent/drafts').send({ personId: JOHN }))
        .body;
      let n = 0;
      cloudinary.uploadImage.mockImplementation(async () => {
        n += 1;
        const url = `https://res.cloudinary.com/x/${n}.jpg`;
        await new Promise((r) => setTimeout(r, 5));
        return url;
      });
      const send = () =>
        post(`/agent/drafts/${draftId}/photos`).attach(
          'photo',
          Buffer.from('img'),
          { filename: 'p.jpg', contentType: 'image/jpeg' },
        );
      const results = await Promise.all([send(), send(), send()]);
      expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(drafts.rows[0].data.photoUrls).toHaveLength(3);
      expect(drafts.rows[0].version).toBe(4);
    });

    it('cambiar la persona nueva tras un intento fallido no reusa la persona ya creada', async () => {
      const { personId, ...rest } = full;
      const { draftId } = (
        await post('/agent/drafts').send({
          ...rest,
          newPerson: { name: 'Bob', lastName: 'Lee', gender: 'Male' },
        })
      ).body;
      bannedService.create.mockRejectedValueOnce(
        new ConflictException('Incident number already exists'),
      );
      await post(`/agent/drafts/${draftId}/confirm`).send({ version: 1 });
      expect(drafts.rows[0].data.createdPersonId).toBe(NEW_PERSON);

      await patch('/agent/drafts/current').send({
        newPerson: { name: 'Robert', lastName: 'Smith', gender: 'Male' },
      });
      expect(drafts.rows[0].data.createdPersonId).toBeUndefined();
      personService.create.mockResolvedValueOnce({
        id: '00000000-0000-4000-8000-000000000004',
      });
      await post(`/agent/drafts/${draftId}/confirm`).send({ version: 2 });
      expect(personService.create).toHaveBeenCalledTimes(2);
      expect(bannedService.create.mock.calls[1][0].personId).toBe(
        '00000000-0000-4000-8000-000000000004',
      );
    });

    it('locales repetidos o número de incidente fuera de rango se rechazan', async () => {
      expect(
        (await post('/agent/drafts').send({ placeIds: [royal.id, royal.id] }))
          .status,
      ).toBe(400);
      expect(
        (await post('/agent/drafts').send({ incidentNumber: 3000000000 }))
          .status,
      ).toBe(400);
    });

    it('un MANAGER sin local no puede confirmar y el borrador lo dice', async () => {
      const res = await post('/agent/drafts', '6').send({
        ...full,
        placeIds: [royal.id],
      });
      expect(res.body.canConfirm).toBe(false);
      expect(res.body.problems).toContain(
        'Your user has no venue assigned, so you cannot create bans.',
      );
    });
  });

  describe('otras razones (texto libre de la web)', () => {
    it('al confirmar se guardan como "Other serious misconduct: <texto>"', async () => {
      const { draftId } = (await post('/agent/drafts').send(full)).body;
      const res = await post(`/agent/drafts/${draftId}/confirm`).send({
        version: 1,
      });
      expect(res.status).toBe(201);
      expect(bannedService.create.mock.calls[0][0].motive).toEqual([
        'Physical or verbal assault',
        'Other serious misconduct: Punched a patron at the bar.',
      ]);
    });

    it('un "Other serious misconduct: ..." en los motivos pasa a otras razones', async () => {
      const { otherReasons, ...rest } = full;
      const res = await post('/agent/drafts').send({
        ...rest,
        motive: [
          'Theft or stealing',
          'Other serious misconduct: Took a bottle',
        ],
      });
      expect(res.body.problems).toEqual([]);
      expect(drafts.rows[0].data).toMatchObject({
        motive: ['Theft or stealing'],
        otherReasons: 'Took a bottle',
      });
    });

    it('un "Other serious misconduct" solo no es un motivo desconocido', async () => {
      const res = await post('/agent/drafts').send({
        ...full,
        motive: ['Theft or stealing', 'Other serious misconduct'],
      });
      expect(res.body.problems).toEqual([]);
      expect(drafts.rows[0].data.motive).toEqual(['Theft or stealing']);
    });
  });

  describe('mensaje del usuario (x-agent-message)', () => {
    it('un número de incidente o una fecha de fin que no dijo no se guardan', async () => {
      const said = encodeURIComponent(
        'Tonight around 10:30 pm he threw a glass.',
      );
      const res = await post('/agent/drafts')
        .set('x-agent-message', said)
        .send({ ...full, incidentNumber: 1, endingDate: '2099-01-01' });
      expect(res.status).toBe(201);
      expect(res.body.missing).toEqual(['incident number', 'ban end date']);

      const ok = await patch('/agent/drafts/current')
        .set('x-agent-message', encodeURIComponent('incident 4521, 6 months'))
        .send({ incidentNumber: 4521, endingDate: '2099-01-01' });
      expect(ok.body.missing).toEqual([]);
    });

    it('un encabezado mal codificado no rompe nada', async () => {
      const res = await post('/agent/drafts')
        .set('x-agent-message', '%E0%A4%A')
        .send(full);
      expect(res.status).toBe(201);
    });
  });
});
