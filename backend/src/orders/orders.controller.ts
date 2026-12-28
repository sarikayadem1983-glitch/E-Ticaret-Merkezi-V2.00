import {
  Body,
  Controller,
  Get,
  Header,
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
  AutoLinkOrderItemsDto,
  BulkSendToPackDto,
  ChangeStatusDto,
  CreateOrderDto,
  ExceptionsQuery,
  LinkOrderItemDto,
  ListOrdersQuery,
} from './orders.dto.js';
import { CUSTOMERS_PII } from '../customers/customers.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { OrdersService, READ, WRITE } from './orders.service.js';

/** SHP-04: one PII read per label; a 50-label job must still pass. */
export const LABEL_LIMIT = { limit: 60, windowMs: 60_000 };

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/**
 * FKC-01: only the reads are shared with FaturaKes Cloud (orders to invoice).
 * Create, reserve and status changes stay PazarVision-only (class default).
 */
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly hits: RateLimiterService,
  ) {}

  @Get()
  @Products('pazarvision', 'faturakes')
  @RequirePermissions(READ)
  list(@CurrentUser() user: AuthUser, @Query() q: ListOrdersQuery) {
    return this.orders.list(user, q, {}, { activeCompaniesOnly: true });
  }

  /** PH2-03: exception queue (SLA, loss, address, stock), most urgent first. Declared before `:id`. */
  @Get('exceptions')
  @RequirePermissions(READ)
  exceptions(@CurrentUser() user: AuthUser, @Query() q: ExceptionsQuery) {
    return this.orders.listExceptions(user, q);
  }

  /** SHP-04: personal data of the label; needs orders:read and customers:pii. */
  @Get(':id/shipping-label')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(READ, CUSTOMERS_PII)
  async shippingLabel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    await this.hits.hit(`shipping-label:${user.sub}`, LABEL_LIMIT);
    return this.orders.shippingLabel(user, id);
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

  /** PH2: sends the selected orders to the packing desk queue (local state only). */
  @Post('bulk/send-to-pack')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  sendToPack(@CurrentUser() user: AuthUser, @Body() dto: BulkSendToPackDto) {
    return this.orders.sendToPack(user, dto.orderIds);
  }

  /** Auto-links unlinked order items of a company by exact barcode or unique SKU. Declared before `:id`. */
  @Post('items/auto-link')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  autoLinkItems(
    @CurrentUser() user: AuthUser,
    @Body() dto: AutoLinkOrderItemsDto,
  ) {
    return this.orders.autoLinkItems(user, dto);
  }

  @Post(':id/items/:itemId/link')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  linkItem(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Param('itemId', uuid) itemId: string,
    @Body() dto: LinkOrderItemDto,
  ) {
    return this.orders.linkItem(user, id, itemId, dto);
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

  /** Rule engine: clears a RULE_FLAG exception on the order (other types return 404). */
  @Post(':id/clear-rule-flag')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  clearRuleFlag(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.orders.clearRuleFlag(user, id);
  }

  /** Rule engine: releases a local invoice hold on the order (unheld orders return 404). */
  @Post(':id/release-invoice-hold')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  releaseInvoiceHold(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    return this.orders.releaseInvoiceHold(user, id);
  }

  /** Rule engine: clears a suggested carrier on the order (orders without one return 404). */
  @Post(':id/clear-suggested-carrier')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  clearSuggestedCarrier(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    return this.orders.clearSuggestedCarrier(user, id);
  }
}
