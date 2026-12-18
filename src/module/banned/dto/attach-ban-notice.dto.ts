import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AttachBanNoticeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileId: string;
}
