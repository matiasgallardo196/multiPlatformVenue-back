import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { PlaceSettingsService } from './place-settings.service';
import { UpdatePlaceSettingsDto } from './dto/update-place-settings.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../user/user.entity';

@Controller('places')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PlaceSettingsController {
  constructor(private readonly settingsService: PlaceSettingsService) {}

  @Roles(UserRole.HEAD_MANAGER)
  @Get(':id/settings')
  getSettings(@Param('id') placeId: string, @Req() req: any) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.getSettings(placeId, userId);
  }

  @Roles(UserRole.HEAD_MANAGER)
  @Patch(':id/settings')
  updateSettings(
    @Param('id') placeId: string,
    @Body() dto: UpdatePlaceSettingsDto,
    @Req() req: any,
  ) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.updateSettings(placeId, dto, userId);
  }

  /**
   * Incoming person-share offers for a venue (venues that offered to share
   * their persons with this place), each flagged accepted/pending.
   */
  @Roles(UserRole.HEAD_MANAGER)
  @Get(':id/settings/incoming-shares')
  getIncomingShares(@Param('id') placeId: string, @Req() req: any) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.getIncomingPersonShareOffers(placeId, userId);
  }

  // NOTE: GET /places/available-for-ban now lives in PlaceController,
  // declared before its `:id` route, so the literal segment is not
  // captured by the param. Keeping it here too would be dead code shadowed
  // by PlaceController's `:id` depending on module load order.

  /**
   * Accept an inbound person share from a source place. The source must
   * already have offered the share via sharePersonsWithPlaceIds.
   */
  @Roles(UserRole.HEAD_MANAGER)
  @Post(':id/settings/accept-share/:sourceId')
  acceptPersonShare(
    @Param('id') placeId: string,
    @Param('sourceId') sourceId: string,
    @Req() req: any,
  ) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.acceptPersonShareFrom(placeId, sourceId, userId);
  }

  /**
   * Revoke a previously accepted inbound person share.
   */
  @Roles(UserRole.HEAD_MANAGER)
  @Delete(':id/settings/accept-share/:sourceId')
  revokePersonShare(
    @Param('id') placeId: string,
    @Param('sourceId') sourceId: string,
    @Req() req: any,
  ) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.revokePersonShareFrom(placeId, sourceId, userId);
  }

  /**
   * One-time migration to populate PersonPlaceAccess for existing data.
   * Only ADMIN can run this.
   */
  @Roles(UserRole.ADMIN)
  @Post('migrate-person-access')
  migratePersonAccess(@Req() req: any) {
    const userId = (req.user as any)?.userId;
    if (!userId) throw new Error('User ID not found in request');
    return this.settingsService.migrateExistingPersonAccess(userId);
  }
}

