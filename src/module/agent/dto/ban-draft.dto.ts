import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export class BanDraftNewPersonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  nickname?: string | null;

  @IsIn(['Male', 'Female'])
  gender: 'Male' | 'Female';
}

/**
 * Campos que el bot puede completar. Todos opcionales; null borra el campo.
 * Las fotos solo entran por el endpoint de fotos.
 */
export class BanDraftInputDto {
  @IsOptional()
  @IsUUID()
  personId?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => BanDraftNewPersonDto)
  newPerson?: BanDraftNewPersonDto | null;

  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(2147483647)
  incidentNumber?: number | null;

  @IsOptional()
  @Matches(DATE, { message: 'startingDate must be YYYY-MM-DD' })
  startingDate?: string | null;

  @IsOptional()
  @Matches(DATE, { message: 'endingDate must be YYYY-MM-DD' })
  endingDate?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(14)
  @IsString({ each: true })
  motive?: string[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  otherReasons?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  incidentReport?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  peopleInvolved?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  actionTaken?: string | null;

  @IsOptional()
  @IsBoolean()
  policeNotified?: boolean | null;

  @IsOptional()
  @Matches(DATE, { message: 'policeNotifiedDate must be YYYY-MM-DD' })
  policeNotifiedDate?: string | null;

  @IsOptional()
  @Matches(TIME, { message: 'policeNotifiedTime must be HH:mm' })
  policeNotifiedTime?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  policeNotifiedEvent?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  placeIds?: string[] | null;
}

export class ConfirmBanDraftDto {
  @IsInt()
  @IsPositive()
  version: number;
}
