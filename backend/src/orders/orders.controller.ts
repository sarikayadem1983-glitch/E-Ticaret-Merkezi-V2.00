import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
  Products,
} from '../auth/decorators.js';
import { ReserveOrderDto } from '../inventory/inventory.dto.js';
import {
  ChangeStatusDto,
  CreateOrderDto,
  ListOrdersQuery,
} from './orders.dto.js';
import { OrdersService, READ, WRITE } from './orders.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/**
 * FKC-01: only the reads are shared with FaturaKes Cloud (orders to invoice).
 * Create, reserve and status changes stay PazarVision-only (class default).
 */
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @Products('pazarvision', 'faturakes')
  @RequirePermissions(READ)
  list(@CurrentUser() user: AuthUser, @Query() q: ListOrdersQuery) {
    return this.orders.list(user, q, {}, { activeCompaniesOnly: true });
  }

  @Get(':id')
  @Products('pazarvision', 'faturakes')
  @RequirePermissions(READ)
  get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.orders.get(user, id);
  }

  @Post()
  @RequirePermissions(WRITE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.orders.create(user, dto);
  }

  @Post(':id/reserve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('inventory:write')
  reserve(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ReserveOrderDto,
  ) {
    return this.orders.reserve(user, id, dto.warehouseId);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  changeStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ChangeStatusDto,
  ) {
    return this.orders.changeStatus(user, id, dto);
  }
}
