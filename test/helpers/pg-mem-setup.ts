/* eslint-disable @typescript-eslint/no-explicit-any */
import { newDb, DataType } from 'pg-mem';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { Banned } from '../../src/shared/entities/banned.entity';
import { BannedHistory } from '../../src/shared/entities/bannedHistory.entity';
import { BannedPlace } from '../../src/shared/entities/bannedPlace.entity';
import { Person } from '../../src/shared/entities/person.entity';
import { PersonHistory } from '../../src/shared/entities/personHistory.entity';
import { PersonPlaceAccess } from '../../src/shared/entities/personPlaceAccess.entity';
import { Place } from '../../src/shared/entities/place.entity';
import { PlaceSettings } from '../../src/shared/entities/placeSettings.entity';
import { User } from '../../src/module/user/user.entity';

const ENTITIES = [
  Banned,
  BannedHistory,
  BannedPlace,
  Person,
  PersonHistory,
  PersonPlaceAccess,
  Place,
  PlaceSettings,
  User,
];

/**
 * Build a fresh pg-mem-backed TypeORM DataSource for a single test.
 *
 * We deliberately do NOT cache between tests: when the NestJS app closes
 * (in afterEach/afterAll) it destroys the DataSource, so reusing it
 * later throws "Driver not Connected". One fresh DataSource per
 * bootstrap is the simplest correct model.
 */
export async function getTestDataSource(): Promise<{ ds: DataSource }> {
  const db = newDb({ autoCreateForeignKeyIndices: true });

  db.public.registerFunction({
    name: 'current_database',
    implementation: () => 'test',
  });
  db.public.registerFunction({
    name: 'version',
    implementation: () => 'PostgreSQL 16.0 (pg-mem)',
  });
  db.public.registerFunction({
    name: 'obj_description',
    args: [DataType.text, DataType.text],
    returns: DataType.text,
    implementation: () => 'pg-mem',
  });
  db.public.registerFunction({
    name: 'uuid_generate_v4',
    returns: DataType.uuid,
    implementation: () => randomUUID(),
    impure: true,
  });
  db.public.registerFunction({
    name: 'gen_random_uuid',
    returns: DataType.uuid,
    implementation: () => randomUUID(),
    impure: true,
  });
  db.registerExtension('uuid-ossp', () => undefined);
  db.registerExtension('pgcrypto', () => undefined);

  db.public.interceptQueries((sql) => {
    if (sql.includes('current_schema')) return [{ current_schema: 'public' }];
    return null;
  });

  const ds: DataSource = await (db.adapters as any).createTypeormDataSource({
    type: 'postgres',
    entities: ENTITIES,
    synchronize: true,
  });
  await ds.initialize();
  return { ds };
}
