import { createHash } from 'node:crypto';
import {
  Body,
  Controller,
  Post,
  UnprocessableEntityException,
  Param,
  HttpStatus,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { AccessService } from '../access/access.service.js';
import { MANAGE } from '../channels/channels.service.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import {
  HB_ORDERS_PULL,
  parseOrdersPayload,
} from './hepsiburada-orders.sync.js';
import {
  HB_STOCK_PRICE_PULL,
  HB_STOCK_PRICE_PUSH,
  parsePushPayload,
} from './hepsiburada-stock-price.sync.js';
import { kinds } from './hepsiburada.sync.js';
const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
@RequireModule('hepsiburada')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/hepsiburada')
export class HepsiburadaController {
  constructor(
    private readonly sync: SyncService,
    private readonly access: AccessService,
  ) {}
  @Post('listings-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  async listings(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
  ) {
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: kinds.listings,
        payload: {},
        idempotencyKey: 'hb-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }
  @Post('catalog-match')
  @HttpCode(HttpStatus.ACCEPTED)
  async catalog(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
  ) {
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: kinds.catalog,
        payload: {},
        idempotencyKey: 'hb-catalog:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-HB-02: reads Hepsiburada price and stock into linked variants (read-only towards Hepsiburada). */
  @Post('stock-price-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  async stockPricePull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
  ) {
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'inventory:write',
    );
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: HB_STOCK_PRICE_PULL,
        payload: { actorUserId: user.sub },
        idempotencyKey:
          'hb-stock-price-pull:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-HB-02: WRITES local stock and Hepsiburada price of 1-50 variants. Manual only. */
  @Post('stock-price-push')
  @HttpCode(HttpStatus.ACCEPTED)
  async stockPricePush(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
    @Body() body: { variantIds?: unknown },
  ) {
    let payload;
    try {
      payload = parsePushPayload({
        actorUserId: user.sub,
        variantIds: body?.variantIds,
      });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [{ field: 'variantIds', message: '1–50 benzersiz varyant id' }],
      });
    }
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'inventory:write',
    );
    const selection = createHash('sha256')
      .update([...payload.variantIds].sort().join(','))
      .digest('hex')
      .slice(0, 16);
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: HB_STOCK_PRICE_PUSH,
        payload: { ...payload },
        idempotencyKey: `hb-stock-price-push:${new Date().toISOString().slice(0, 16)}:${selection}`,
      }),
    };
  }

  /** INT-HB-03a: reads Hepsiburada orders of the last 1-14 days into local orders (read-only towards Hepsiburada). */
  @Post('orders-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  async ordersPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
    @Body() body: { days?: unknown },
  ) {
    let payload;
    try {
      payload = parseOrdersPayload({ days: body?.days ?? 3 });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [{ field: 'days', message: '1–14 arası tam sayı' }],
      });
    }
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'inventory:write',
    );
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: HB_ORDERS_PULL,
        payload: { ...payload },
        idempotencyKey: `hb-orders-pull:${payload.days}:${new Date().toISOString().slice(0, 16)}`,
      }),
    };
  }
}
