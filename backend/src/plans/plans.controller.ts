import { Controller, Get } from '@nestjs/common';
import { RequirePermissions, Products } from '../auth/decorators.js';
import { PlansService } from './plans.service.js';

/** SUB-01: the tenant's plan, limits and usage (read-only). */
/** FKC-01: shared by PazarVision and FaturaKes Cloud. */
@Products('pazarvision', 'faturakes')
@Controller('plan')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @RequirePermissions('users:manage')
  async current() {
    return { data: await this.plans.current() };
  }
}
