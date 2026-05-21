import { IsUUID, IsEnum, IsOptional, IsBoolean } from 'class-validator';

export enum ImportBansFilter {
  ACTIVE_ONLY = 'active_only',
  ALL = 'all',
}

export class ImportBansDto {
  @IsUUID()
  sourcePlaceId: string;

  @IsUUID()
  targetPlaceId: string;

  @IsOptional()
  @IsEnum(ImportBansFilter)
  filter?: ImportBansFilter; // default: active_only

  /**
   * ADMIN override required when the target place has NOT explicitly
   * opted in to receive bans from the source place (no PlaceSettings
   * consent). Without this flag the import is rejected to prevent
   * accidental cross-org data transfer.
   */
  @IsOptional()
  @IsBoolean()
  allowCrossOrg?: boolean;
}
