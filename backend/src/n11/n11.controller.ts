import { createHash } from 'node:crypto';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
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
import { N11_ORDERS_PULL, parseOrdersPayload } from './n11-orders.sync.js';
import {
  N11_STOCK_PRICE_PULL,
  N11_STOCK_PRICE_PUSH,
  parsePushPayload,
} from './n11-stock-price.sync.js';
import { N11_LISTINGS_PULL } from './n11.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@RequireModule('n11')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/n11')
export class N11Controller {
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
        kind: N11_LISTINGS_PULL,
        payload: {},
        idempotencyKey: 'n11-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-N11-02: reads n11 price and stock into linked variants (read-only towards n11). */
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
        kind: N11_STOCK_PRICE_PULL,
        payload: { actorUserId: user.sub },
        idempotencyKey:
          'n11-stock-price-pull:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-N11-02: WRITES local stock and n11 price of 1-50 variants. Manual only. */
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
        kind: N11_STOCK_PRICE_PUSH,
        payload: { ...payload },
        idempotencyKey: `n11-stock-price-push:${new Date().toISOString().slice(0, 16)}:${selection}`,
      }),
    };
  }

  /** INT-N11-03a: reads n11 shipment packages of the last 1-14 days into local orders (read-only towards n11). */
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
        kind: N11_ORDERS_PULL,
        payload: { ...payload },
        idempotencyKey: `n11-orders-pull:${payload.days}:${new Date().toISOString().slice(0, 16)}`,
      }),
    };
  }
}
