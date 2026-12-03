import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module.js';
import { PlanLimitsService } from './plan-limits.service.js';

/** SUB-04: plan limit checks; depends only on tenants (no cycles with feature modules). */
@Module({
  imports: [TenantsModule],
  providers: [PlanLimitsService],
  exports: [PlanLimitsService],
})
export class PlanLimitsModule {}
