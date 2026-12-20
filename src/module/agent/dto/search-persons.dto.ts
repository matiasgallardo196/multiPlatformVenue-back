import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SearchPersonsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  q: string;
}
