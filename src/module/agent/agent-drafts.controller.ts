import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../auth/public.decorator';
import { UserRole } from '../user/user.entity';
import { AgentGuard, AgentMinRole } from './agent.guard';
import { BanDraftService, DraftPhoto } from './ban-draft.service';
import { BanDraftInputDto, ConfirmBanDraftDto } from './dto/ban-draft.dto';
import { dropUnsaid, readSaid } from './said-filter';

/** Mensaje del usuario que mandó n8n, para no guardar datos que no dijo. */
const SAID_HEADER = 'x-agent-message';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/**
 * Borradores de ban del bot. Confirmar y cancelar los llama n8n al tocar un
 * botón, nunca el modelo: el agente no tiene herramientas para eso.
 */
@Public()
@UseGuards(AgentGuard)
@Controller('agent')
export class AgentDraftsController {
  constructor(private readonly drafts: BanDraftService) {}

  @AgentMinRole(UserRole.MANAGER)
  @Get('ban-options')
  options() {
    return this.drafts.options();
  }

  @AgentMinRole(UserRole.MANAGER)
  @Post('drafts')
  start(@Body() body: BanDraftInputDto, @Req() req: any) {
    return this.drafts.start(
      req.user.userId,
      dropUnsaid(body, readSaid(req.headers?.[SAID_HEADER])),
    );
  }

  @AgentMinRole(UserRole.MANAGER)
  @Patch('drafts/current')
  update(@Body() body: BanDraftInputDto, @Req() req: any) {
    return this.drafts.updateCurrent(
      req.user.userId,
      dropUnsaid(body, readSaid(req.headers?.[SAID_HEADER])),
    );
  }

  /** Lo usa n8n con cada foto para saber si hay borrador abierto (STAFF recibe null). */
  @Get('drafts/current')
  current(@Req() req: any) {
    return this.drafts.current(req.user.userId);
  }

  @AgentMinRole(UserRole.MANAGER)
  @Post('drafts/:id/photos')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: MAX_PHOTO_BYTES } }),
  )
  addPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: DraftPhoto | undefined,
    @Req() req: any,
  ) {
    return this.drafts.addPhoto(req.user.userId, id, file);
  }

  @AgentMinRole(UserRole.MANAGER)
  @Post('drafts/:id/confirm')
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmBanDraftDto,
    @Req() req: any,
  ) {
    return this.drafts.confirm(req.user.userId, id, body.version);
  }

  @AgentMinRole(UserRole.MANAGER)
  @Post('drafts/:id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.drafts.cancel(req.user.userId, id);
  }
}
