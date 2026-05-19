import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlaceSettings } from '../entities/placeSettings.entity';
import { TenantScopeService } from './tenant-scope.service';

@Module({
  imports: [TypeOrmModule.forFeature([PlaceSettings])],
  providers: [TenantScopeService],
  exports: [TenantScopeService],
})
export class TenantScopeModule {}
