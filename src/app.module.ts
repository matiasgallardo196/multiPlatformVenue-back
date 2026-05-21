import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './db/database.module';
import { PersonModule } from './module/person/person.module';
import { BannedModule } from './module/banned/banned.module';
import { PlaceModule } from './module/place/place.module';
import { CloudinaryModule } from './module/cloudinary/cloudinary.module';
import { AuthModule } from './module/auth/auth.module';
import { UserModule } from './module/user/user.module';
import { DashboardModule } from './module/dashboard/dashboard.module';
import { PlaceSettingsModule } from './module/place-settings/place-settings.module';
import { JwtAuthGuard } from './module/auth/jwt-auth.guard';
import { RolesGuard } from './module/auth/roles.guard';
import { UserThrottlerGuard } from './shared/guards/user-throttler.guard';
import { THROTTLE_TTL, THROTTLE_LIMIT } from './config/env.loader';

@Module({
  imports: [
    // Rate limiting configured via environment variables
    ThrottlerModule.forRoot([{
      ttl: THROTTLE_TTL,
      limit: THROTTLE_LIMIT,
    }]),
    DatabaseModule,
    PersonModule,
    BannedModule,
    PlaceModule,
    CloudinaryModule,
    AuthModule,
    UserModule,
    DashboardModule,
    PlaceSettingsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: UserThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}

