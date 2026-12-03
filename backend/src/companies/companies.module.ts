import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CompaniesController } from './companies.controller.js';
import { CompaniesRepository } from './companies.repository.js';
import { CompaniesService } from './companies.service.js';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module.js';

@Module({
  imports: [AccessModule, PlanLimitsModule],
  controllers: [CompaniesController],
  providers: [CompaniesRepository, CompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
