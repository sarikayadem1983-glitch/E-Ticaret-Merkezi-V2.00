import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  CreateOrderDto,
  CreateReceiptDto,
  CreateSupplierDto,
  ListPurchasingQuery,
  UpdateSupplierDto,
} from './purchasing.dto.js';
import { PurchasingService, READ, WRITE } from './purchasing.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('purchasing')
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  @Get('suppliers')
  @RequirePermissions(READ)
  listSuppliers(@CurrentUser() user: AuthUser, @Query() q: ListPurchasingQuery) {
    return this.purchasing.listSuppliers(user, q);
  }

  @Post('suppliers')
  @RequirePermissions(WRITE)
  createSupplier(@CurrentUser() user: AuthUser, @Body() dto: CreateSupplierDto) {
    return this.purchasing.createSupplier(user, dto);
  }

  @Patch('suppliers/:id')
  @RequirePermissions(WRITE)
  updateSupplier(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.purchasing.updateSupplier(user, id, dto);
  }

  @Get('orders')
  @RequirePermissions(READ)
  listOrders(@CurrentUser() user: AuthUser, @Query() q: ListPurchasingQuery) {
    return this.purchasing.listOrders(user, q);
  }

  @Get('orders/:id')
  @RequirePermissions(READ)
  getOrder(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.purchasing.getOrder(user, id);
  }

  @Post('orders')
  @RequirePermissions(WRITE)
  createOrder(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.purchasing.createOrder(user, dto);
  }

  @Post('orders/:id/receipts')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  receive(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CreateReceiptDto,
  ) {
    return this.purchasing.receive(user, id, dto);
  }

  @Post('orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  cancelOrder(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.purchasing.cancelOrder(user, id);
  }
}
