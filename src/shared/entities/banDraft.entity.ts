import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../module/user/user.entity';
import { Banned } from './banned.entity';

export type BanDraftStatus = 'open' | 'confirmed' | 'cancelled' | 'expired';

/** Persona que se crea al confirmar, si no existía. */
export interface BanDraftNewPerson {
  name: string;
  lastName?: string | null;
  nickname?: string | null;
  gender: 'Male' | 'Female';
}

/** Campos del ban que el bot va completando. Fechas como YYYY-MM-DD. */
export interface BanDraftData {
  personId?: string | null;
  newPerson?: BanDraftNewPerson | null;
  incidentNumber?: number | null;
  startingDate?: string | null;
  endingDate?: string | null;
  motive?: string[] | null;
  /** Texto libre de "Other serious misconduct": siempre, con el detalle de lo que pasó. */
  otherReasons?: string | null;
  incidentReport?: string | null;
  peopleInvolved?: string | null;
  actionTaken?: string | null;
  policeNotified?: boolean | null;
  policeNotifiedDate?: string | null;
  policeNotifiedTime?: string | null;
  policeNotifiedEvent?: string | null;
  placeIds?: string[] | null;
  /** Solo las agrega el endpoint de fotos. */
  photoUrls?: string[];
  /** Persona nueva ya creada en un intento de confirmar que falló después. */
  createdPersonId?: string;
}

// Igual que la migración 011 (en dev TypeORM sincroniza la tabla desde acá)
@Entity({ name: 'ban_drafts' })
@Check(`"status" IN ('open', 'confirmed', 'cancelled', 'expired')`)
@Index('ban_drafts_one_open_per_user', ['createdByUserId'], {
  unique: true,
  where: `"status" = 'open'`,
})
export class BanDraft {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  createdByUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'createdByUserId' })
  createdBy?: User;

  @Column({ type: 'varchar', length: 16, default: 'telegram' })
  channel: 'telegram';

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  data: BanDraftData;

  @Column({ type: 'varchar', length: 16, default: 'open' })
  status: BanDraftStatus;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'uuid', nullable: true })
  bannedId: string | null;

  @ManyToOne(() => Banned, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'bannedId' })
  banned?: Banned | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;
}
