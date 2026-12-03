import { Controller, Get } from '@nestjs/common';
import { RequirePermissions } from '../auth/decorators.js';
import { PlansService } from './plans.service.js';

/** SUB-01: the tenant's plan, limits and usage (read-only). */
@Controller('plan')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @RequirePermissions('users:manage')
  async current() {
    return { data: await this.plans.current() };
  }
}
