import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Banned } from 'src/shared/entities/banned.entity';
import { Person } from 'src/shared/entities/person.entity';
import { BannedPlace } from 'src/shared/entities/bannedPlace.entity';
import { Place } from 'src/shared/entities/place.entity';
import { BannedHistory } from 'src/shared/entities/bannedHistory.entity';
import { PersonPlaceAccess } from 'src/shared/entities/personPlaceAccess.entity';
import { PlaceSettings } from 'src/shared/entities/placeSettings.entity';
import { BannedService } from './banned.service';
import { BannedController } from './banned.controller';
import { BanNoticeService } from './ban-notice.service';
import { BanNoticeController } from './ban-notice.controller';
import { BanNoticeSecretGuard } from './ban-notice-secret.guard';
import { UserModule } from '../user/user.module';

@Module({
  imports: [
    HttpModule,
    TypeOrmModule.forFeature([Banned, Person, BannedPlace, Place, BannedHistory, PersonPlaceAccess, PlaceSettings]),
    UserModule,
  ],
  providers: [BannedService, BanNoticeService, BanNoticeSecretGuard],
  controllers: [BannedController, BanNoticeController],
  exports: [BannedService, BanNoticeService],
})
export class BannedModule {}

