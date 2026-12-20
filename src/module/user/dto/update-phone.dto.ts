import { IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdatePhoneDto {
  // null borra el teléfono y desvincula al usuario del bot.
  // El campo es obligatorio: un body vacío no puede desvincular por error.
  @ValidateIf((o) => o.phone !== null)
  @IsString()
  @MaxLength(32)
  phone: string | null;
}
