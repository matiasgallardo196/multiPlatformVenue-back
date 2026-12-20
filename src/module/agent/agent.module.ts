import { Module } from '@nestjs/common';
import { BannedModule } from '../banned/banned.module';
import { PersonModule } from '../person/person.module';
import { UserModule } from '../user/user.module';
import { AgentController } from './agent.controller';
import { AgentGuard } from './agent.guard';
import { AgentService } from './agent.service';

@Module({
  imports: [UserModule, PersonModule, BannedModule],
  controllers: [AgentController],
  providers: [AgentService, AgentGuard],
})
export class AgentModule {}
