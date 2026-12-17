import { Module } from '@nestjs/common';
import { AiEngineModule } from '../ai-engine/ai-engine.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { AiAssistantController } from './ai-assistant.controller.js';
import { AiAssistantService } from './ai-assistant.service.js';

/** AIE-02: read-only assistant; builds facts from reports, answers via ai-engine. */
@Module({
  imports: [AiEngineModule, ReportsModule],
  controllers: [AiAssistantController],
  providers: [AiAssistantService],
})
export class AiAssistantModule {}
