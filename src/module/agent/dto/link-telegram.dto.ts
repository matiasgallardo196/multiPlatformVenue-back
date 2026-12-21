import { IsString, Matches, MaxLength } from 'class-validator';

export class LinkTelegramDto {
  @IsString()
  @Matches(/^\d{1,32}$/)
  telegramUserId: string;

  @IsString()
  @MaxLength(32)
  phone: string;
}
