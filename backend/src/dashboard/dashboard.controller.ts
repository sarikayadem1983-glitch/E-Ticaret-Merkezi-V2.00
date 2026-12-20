import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { OrdersService, READ } from '../orders/orders.service.js';
import { DashboardService } from './dashboard.service.js';

export class KpiQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;
}

/** No single permission: each KPI checks its own and is null when not allowed. */
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly orders: OrdersService,
  ) {}

  @Get('kpis')
  kpis(@CurrentUser() user: AuthUser, @Query() q: KpiQuery) {
    return this.dashboard.kpis(user, q.company_id);
  }

  /** PH2-03: unshipped orders by time left (1h, 4h, 8h, overdue). */
  @Get('sla-radar')
  @RequirePermissions(READ)
  slaRadar(@CurrentUser() user: AuthUser, @Query() q: KpiQuery) {
    return this.orders.slaRadar(user, q.company_id);
  }
}
