import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlaceSettings } from '../entities/placeSettings.entity';
import { Place } from '../entities/place.entity';
import { TenantScopeService } from './tenant-scope.service';
import { TenantScopingInterceptor } from './tenant-scope.interceptor';
import { UserModule } from '../../module/user/user.module';

@Module({
  imports: [TypeOrmModule.forFeature([PlaceSettings, Place]), UserModule],
  providers: [TenantScopeService, TenantScopingInterceptor],
  exports: [TenantScopeService, TenantScopingInterceptor],
})
export class TenantScopeModule {}
