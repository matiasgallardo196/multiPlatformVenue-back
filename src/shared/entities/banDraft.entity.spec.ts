import { getMetadataArgsStorage } from 'typeorm';
import { BanDraft } from './banDraft.entity';

// Con synchronize (dev), TypeORM deja la tabla como dice la entidad:
// tiene que declarar lo mismo que la migración 011.
describe('BanDraft entity', () => {
  const storage = getMetadataArgsStorage();

  it('declara las claves foráneas de la migración', () => {
    const relations = storage.relations.filter((r) => r.target === BanDraft);
    const onDelete = Object.fromEntries(
      relations.map((r) => [r.propertyName, r.options.onDelete]),
    );
    expect(onDelete).toEqual({ createdBy: 'CASCADE', banned: 'SET NULL' });
  });

  it('declara el CHECK de status', () => {
    const checks = storage.checks.filter((c) => c.target === BanDraft);
    expect(checks.map((c) => c.expression)).toEqual([
      `"status" IN ('open', 'confirmed', 'cancelled', 'expired')`,
    ]);
  });
});
