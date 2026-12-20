import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { WarehouseService } from './warehouse.service.js';

export class AtpQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  per_page: number = 50;

  @IsOptional()
  @IsUUID()
  company_id?: string;
}

@Controller('warehouse')
export class WarehouseController {
  constructor(private readonly warehouse: WarehouseService) {}

  /** Physical, reserved, safety, ATP, sales velocity and days until stock-out per variant. */
  @Get('atp')
  @RequirePermissions('products:read')
  atp(@CurrentUser() user: AuthUser, @Query() q: AtpQuery) {
    return this.warehouse.atpReport(user, q);
  }
}
