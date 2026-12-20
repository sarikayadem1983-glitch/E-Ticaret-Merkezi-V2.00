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
import {
  AMAZON_ORDERS_PULL,
  parseOrdersPayload,
} from './amazon-orders.sync.js';
import {
  AMAZON_STOCK_PRICE_PULL,
  AMAZON_STOCK_PRICE_PUSH,
  parsePushPayload,
} from './amazon-stock-price.sync.js';
import { AMAZON_LISTINGS_PULL } from './amazon.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@RequireModule('amazon')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/amazon')
export class AmazonController {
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
        kind: AMAZON_LISTINGS_PULL,
        payload: {},
        idempotencyKey:
          'amazon-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-AMZ-02: reads Amazon price and stock into linked variants (read-only towards Amazon). */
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
        kind: AMAZON_STOCK_PRICE_PULL,
        payload: { actorUserId: user.sub },
        idempotencyKey:
          'amazon-stock-price-pull:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }

  /** INT-AMZ-02: WRITES local stock and Amazon price of 1-50 variants. Manual only. */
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
        kind: AMAZON_STOCK_PRICE_PUSH,
        payload: { ...payload },
        idempotencyKey: `amazon-stock-price-push:${new Date().toISOString().slice(0, 16)}:${selection}`,
      }),
    };
  }

  /** INT-AMZ-03a: reads Amazon orders of the last 1-14 days into local orders (read-only towards Amazon). */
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
        kind: AMAZON_ORDERS_PULL,
        payload: { ...payload },
        idempotencyKey: `amazon-orders-pull:${payload.days}:${new Date().toISOString().slice(0, 16)}`,
      }),
    };
  }
}
