import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CompetitorsController } from './competitors.controller.js';
import { CompetitorsService } from './competitors.service.js';

/** Manual competitor tracking: owns its two tables, reads no other module's tables. */
@Module({
  imports: [AccessModule],
  controllers: [CompetitorsController],
  providers: [CompetitorsService],
})
export class CompetitorsModule {}
