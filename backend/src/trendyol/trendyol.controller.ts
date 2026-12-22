import { RequireModule } from '../auth/decorators.js';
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
  RequirePermissions,
} from '../auth/decorators.js';
import { MANAGE } from '../channels/channels.service.js';
import { SyncService } from '../sync/sync.service.js';
import { AccessService } from '../access/access.service.js';
import {
  MAX_IMPORT_LIMIT,
  parseImportPayload,
  TRENDYOL_PRODUCTS_IMPORT,
  TRENDYOL_PRODUCTS_PULL,
} from './trendyol-products.sync.js';
import { TRENDYOL_STOCK_PRICE_PULL } from './trendyol-stock-price.sync.js';
import {
  parsePushPayload,
  TRENDYOL_STOCK_PRICE_PUSH,
} from './trendyol-stock-price-push.sync.js';
import { SyncError } from '../sync/sync-errors.js';
import {
  MAX_DAYS,
  parseOrdersPayload,
  TRENDYOL_ORDERS_PULL,
} from './trendyol-orders.sync.js';
import {
  MAX_CONTENT_PRODUCTS,
  parseContentPushPayload,
  TRENDYOL_CONTENT_PUSH,
} from './trendyol-content-push.sync.js';
import {
  CLAIM_DEFAULT_DAYS,
  CLAIM_MAX_DAYS,
  parseClaimsPayload,
  TRENDYOL_CLAIMS_PULL,
} from './trendyol-claims.sync.js';
import {
  parseQuestionsPayload,
  QUESTION_DEFAULT_DAYS,
  QUESTION_MAX_DAYS,
  TRENDYOL_QUESTIONS_PULL,
} from './trendyol-questions.sync.js';
import { TRENDYOL_BUYBOX_PULL } from './trendyol-buybox.sync.js';

import { ChannelMappingService } from '../catalog/channel-mapping.service.js';
import {
  parseAttributesPayload,
  TRENDYOL_ATTRIBUTES_PULL,
  TRENDYOL_CATEGORIES_PULL,
} from './trendyol-categories.sync.js';

import {
  createKey,
  MAX_CREATE_PRODUCTS,
  parseCreatePayload,
  TRENDYOL_PRODUCT_CREATE,
} from './trendyol-product-create.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** One pull per account per minute: a double click returns the same job. */
export function pullKey(now: Date = new Date()): string {
  return `products-pull:${now.toISOString().slice(0, 16)}`;
}

/** INT-TY-01a: starts the read-only Trendyol product pull + match. */
@RequireModule('trendyol')
@Controller('companies/:companyId/channel-accounts/:accountId/trendyol')
export class TrendyolController {
  constructor(
    private readonly sync: SyncService,
    private readonly access: AccessService,
    private readonly mapping: ChannelMappingService,
  ) {}

  /** INT-TY-01b-2: Trendyol's category tree (read-only towards Trendyol). */
  @Post('categories-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async categoriesPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    await this.mapping.assertCanWriteTree(user);
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_CATEGORIES_PULL,
      payload: {},
      idempotencyKey: pullKey().replace('products-pull', 'categories-pull'),
    });
    return { data: job };
  }

  /** INT-TY-01b-2: attributes and values of one leaf category. */
  @Post('category-attributes-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async attributesPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body: { externalId?: unknown },
  ) {
    let payload;
    try {
      payload = parseAttributesPayload(body);
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [{ field: 'externalId', message: 'Kategori kimliği sayıdır' }],
      });
    }
    await this.mapping.assertLeafCategory(user, 'trendyol', payload.externalId);
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_ATTRIBUTES_PULL,
      payload,
      idempotencyKey: `attributes-pull:${payload.externalId}:${new Date().toISOString().slice(0, 16)}`,
    });
    return { data: job };
  }

  /**
   * INT-TY-01b-2: WRITES new products to Trendyol (manual, after confirmation).
   * Needs products:write as well.
   */
  @Post('products-create')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async create(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body: { productIds?: unknown },
  ) {
    let payload;
    try {
      payload = parseCreatePayload({
        actorUserId: user.sub,
        productIds: body?.productIds,
      });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [
          {
            field: 'productIds',
            message: `1–${MAX_CREATE_PRODUCTS} benzersiz ürün id`,
          },
        ],
      });
    }
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_PRODUCT_CREATE,
      payload,
      idempotencyKey: createKey(payload.productIds),
    });
    return { data: job };
  }

  @Post('products-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async pull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_PRODUCTS_PULL,
      payload: {},
      idempotencyKey: pullKey(),
    });
    return { data: job };
  }

  /**
   * Pull + match, then creates draft local products for unmatched Trendyol
   * products (read-only towards Trendyol). Needs products:write as well.
   */
  @Post('products-import')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async import(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body?: { limit?: unknown },
  ) {
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    const raw: Record<string, unknown> = { actorUserId: user.sub };
    if (body?.limit !== undefined) raw.limit = body.limit;
    let payload;
    try {
      payload = parseImportPayload(raw);
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [
          {
            field: 'limit',
            message: `1–${MAX_IMPORT_LIMIT} arası tam sayı`,
          },
        ],
      });
    }
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_PRODUCTS_IMPORT,
      payload: { ...payload },
      idempotencyKey:
        pullKey().replace('products-pull', 'products-import') +
        (payload.limit === undefined ? '' : `:limit-${payload.limit}`),
    });
    return { data: job };
  }

  /**
   * INT-TY-02a: reads Trendyol stock + sale price into linked local variants
   * (read-only towards Trendyol). Writes prices and opening stock: needs
   * products:write and inventory:write as well.
   */
  @Post('stock-price-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async stockPrice(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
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
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_STOCK_PRICE_PULL,
      payload: { actorUserId: user.sub },
      idempotencyKey: pullKey().replace('products-pull', 'stock-price-pull'),
    });
    return { data: job };
  }

  /**
   * INT-TY-02b: WRITES local stock and the Trendyol price of the given
   * variants (1–50) to Trendyol. Manual only. Needs products:write and
   * inventory:write for the company. The same selection within a minute
   * returns the same job.
   */
  @Post('stock-price-push')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async stockPricePush(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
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
    // Writes to the live store: needs write rights on both sides.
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
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_STOCK_PRICE_PUSH,
      payload: { ...payload },
      idempotencyKey: `stock-price-push:${new Date().toISOString().slice(0, 16)}:${selection}`,
    });
    return { data: job };
  }

  /**
   * INT-TY-01b: WRITES the local name and description of the given products
   * (1–20) to their approved Trendyol content. Manual only; needs
   * products:write. The same selection within a minute returns the same job.
   */
  @Post('content-push')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async contentPush(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body: { productIds?: unknown },
  ) {
    let payload;
    try {
      payload = parseContentPushPayload({
        actorUserId: user.sub,
        productIds: body?.productIds,
      });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [
          {
            field: 'productIds',
            message: `1–${MAX_CONTENT_PRODUCTS} benzersiz ürün id`,
          },
        ],
      });
    }
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    const selection = createHash('sha256')
      .update([...payload.productIds].sort().join(','))
      .digest('hex')
      .slice(0, 16);
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_CONTENT_PUSH,
      payload: { ...payload },
      idempotencyKey: `content-push:${new Date().toISOString().slice(0, 16)}:${selection}`,
    });
    return { data: job };
  }

  /**
   * INT-TY-03a: reads Trendyol shipment packages of the last `days` (1–14,
   * default 3) into local orders (read-only towards Trendyol). Reserves or
   * releases local stock as statuses change: needs orders:write and
   * inventory:write as well.
   */
  @Post('orders-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async ordersPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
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
        errors: [{ field: 'days', message: `1–${MAX_DAYS} arası tam sayı` }],
      });
    }
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'inventory:write',
    );
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_ORDERS_PULL,
      payload: { ...payload },
      idempotencyKey: `${pullKey().replace('products-pull', 'orders-pull')}:${payload.days}`,
    });
    return { data: job };
  }

  /**
   * INT-TY-03b: reads Trendyol return claims opened in the last `days` (1-60,
   * default 30), read-only towards Trendyol. Accepted claim items restock local stock
   * once each: needs orders:write and inventory:write as well.
   */
  @Post('claims-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async claimsPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body: { days?: unknown },
  ) {
    let payload;
    try {
      payload = parseClaimsPayload({ days: body?.days ?? CLAIM_DEFAULT_DAYS });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [
          { field: 'days', message: `1–${CLAIM_MAX_DAYS} arası tam sayı` },
        ],
      });
    }
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'inventory:write',
    );
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_CLAIMS_PULL,
      payload: { ...payload },
      idempotencyKey: `${pullKey().replace('products-pull', 'claims-pull')}:${payload.days}`,
    });
    return { data: job };
  }

  /**
   * Reads Trendyol customer questions of the last `days` (1–60, default 30),
   * read-only towards Trendyol. Needs orders:write as well.
   */
  @Post('questions-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async questionsPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Body() body?: { days?: unknown },
  ) {
    let payload;
    try {
      payload = parseQuestionsPayload({
        days: body?.days ?? QUESTION_DEFAULT_DAYS,
      });
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz istek',
        errors: [
          {
            field: 'days',
            message: `1–${QUESTION_MAX_DAYS} arası tam sayı`,
          },
        ],
      });
    }
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_QUESTIONS_PULL,
      payload: { ...payload },
      idempotencyKey: `${pullKey().replace('products-pull', 'questions-pull')}:${payload.days}`,
    });
    return { data: job };
  }

  /**
   * Reads Trendyol Buybox status for linked variants (read-only towards Trendyol).
   * Needs products:write as well.
   */
  @Post('buybox-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(MANAGE)
  async buyboxPull(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    await this.access.assertCompanyPermission(
      user,
      companyId,
      'products:write',
    );
    const job = await this.sync.start(user, {
      companyId,
      channelAccountId: accountId,
      kind: TRENDYOL_BUYBOX_PULL,
      payload: {},
      idempotencyKey: pullKey().replace('products-pull', 'buybox-pull'),
    });
    return { data: job };
  }
}
