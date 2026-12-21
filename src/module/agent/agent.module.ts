import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BanDraft } from '../../shared/entities/banDraft.entity';
import { Banned } from '../../shared/entities/banned.entity';
import { Place } from '../../shared/entities/place.entity';
import { BannedModule } from '../banned/banned.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { PersonModule } from '../person/person.module';
import { UserModule } from '../user/user.module';
import { AgentDraftsController } from './agent-drafts.controller';
import { AgentController } from './agent.controller';
import { AgentGuard } from './agent.guard';
import { AgentService } from './agent.service';
import { BanDraftService } from './ban-draft.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([BanDraft, Banned, Place]),
    UserModule,
    PersonModule,
    BannedModule,
    CloudinaryModule,
  ],
  controllers: [AgentController, AgentDraftsController],
  providers: [AgentService, AgentGuard, BanDraftService],
})
export class AgentModule {}
