import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { BanNoticeService } from '../banned/ban-notice.service';
import { AgentGuard, AgentSecretOnly } from './agent.guard';
import { AgentService } from './agent.service';
import { LinkTelegramDto } from './dto/link-telegram.dto';
import { SearchPersonsDto } from './dto/search-persons.dto';

/** Endpoints que usa n8n para el bot. @Public solo saltea el JWT: rige AgentGuard. */
@Public()
@UseGuards(AgentGuard)
@Controller('agent')
export class AgentController {
  constructor(
    private readonly agentService: AgentService,
    private readonly banNoticeService: BanNoticeService,
  ) {}

  @AgentSecretOnly()
  @Post('link')
  @HttpCode(200)
  link(@Body() body: LinkTelegramDto) {
    return this.agentService.link(body.telegramUserId, body.phone);
  }

  @Get('me')
  me(@Req() req: any) {
    return this.agentService.me(req.user.userId);
  }

  @Get('persons/search')
  search(@Query() query: SearchPersonsDto, @Req() req: any) {
    return this.agentService.searchPersons(query.q, req.user.userId);
  }

  @Get('persons/:id/bans')
  personBans(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.agentService.personBans(id, req.user.userId);
  }

  @Get('bans/:id/notice')
  async notice(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const file = await this.banNoticeService.downloadNotice(
      id,
      req.user.userId,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Length': String(file.buffer.length),
      'Cache-Control': 'private, no-store',
    });
    res.send(file.buffer);
  }
}
