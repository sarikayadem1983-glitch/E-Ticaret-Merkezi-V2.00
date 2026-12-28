import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { LIST_CHANNEL, money } from '../catalog/pricing.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { Prisma } from '../generated/prisma/client.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  buildProfitReport,
  calculateOrderProfit,
  PROFIT_EXCLUDED_STATUSES,
  type OrderProfitResult,
} from './engine/order-profit.js';
import {
  calculateProfit,
  type CostProfile,
  defaultCostProfile,
  type ListingOverrides,
} from './engine/profit-calc.js';
import type {
  CreateCategoryCommissionDto,
  CreateCostProfileDto,
  EffectiveCostProfileQuery,
  ListCategoryCommissionsQuery,
  ListCostProfilesQuery,
  ListListingOverridesQuery,
  ProductProfitQuery,
  ProfitReportQuery,
  ShippingBracketDto,
  UpdateCategoryCommissionDto,
  UpdateCostProfileDto,
  UpsertListingOverrideDto,
} from './profit.dto.js';
import {
  ProfitRepository,
  toCategoryCommission,
  toCostProfile,
  toListingOverride,
} from './profit.repository.js';

const MODULE = 'profit';

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

function assertUniqueBrackets(brackets: ShippingBracketDto[] | undefined) {
  if (!brackets?.length) return;
  const seen = new Set<string>();
  for (const b of brackets) {
    const key = new Prisma.Decimal(b.maxDesi).toFixed(2);
    if (seen.has(key)) {
      throw new UnprocessableEntityException({
        code: 'SHIPPING_BRACKET_DUPLICATE',
        message:
          'Aynı desi üst sınırı bir profilde birden fazla kez tanımlanamaz',
      });
    }
    seen.add(key);
  }
}

function assertDateRange(validFrom: Date, validTo: Date | null) {
  if (validTo && validTo.getTime() <= validFrom.getTime()) {
    throw new UnprocessableEntityException({
      code: 'INVALID_DATE_RANGE',
      message: 'Bitiş tarihi başlangıç tarihinden sonra olmalıdır',
    });
  }
}

/** Caches the promise per key, so concurrent asks share one query. */
function memo<T>(load: (key: string) => PromiseLike<T>) {
  const cache = new Map<string, Promise<T>>();
  return (key: string) => {
    let hit = cache.get(key);
    if (!hit) cache.set(key, (hit = Promise.resolve(load(key))));
    return hit;
  };
}

@Injectable()
export class ProfitService {
  constructor(
    private readonly repository: ProfitRepository,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  private async assertTenantWriter(user: AuthUser) {
    const scope = await this.access.companyScope(user, 'products:write');
    if (scope !== null) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bu işlem için mağaza geneli ürün yazma yetkisi gerekir',
      });
    }
  }

  /** Hides cross-company existence inside the same tenant behind a uniform 404 message. */
  private async assertCompanyAccess(
    user: AuthUser,
    companyId: string,
    permission: string,
    notFoundMessage: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: notFoundMessage,
        });
      }
      throw err;
    }
  }

  private async assertCompanyActive(companyId: string, tx?: PrismaTx) {
    const active = await this.companies.activeByIds([companyId], tx);
    if (active.length === 0) {
      throw new ConflictException({
        code: 'COMPANY_INACTIVE',
        message: 'Pasif firmada işlem yapılamaz',
      });
    }
  }

  private async resolveCompanyFilter(
    user: AuthUser,
    permission: string,
    requestedCompanyId?: string,
  ): Promise<string[] | undefined> {
    const scope = await this.access.companyScope(user, permission);
    if (scope === null) {
      return requestedCompanyId ? [requestedCompanyId] : undefined;
    }
    if (requestedCompanyId) {
      return scope.includes(requestedCompanyId) ? [requestedCompanyId] : [];
    }
    return scope;
  }

  // ---- Cost Profiles ----

  async listProfiles(user: AuthUser, query: ListCostProfilesQuery) {
    const companyIds = await this.resolveCompanyFilter(
      user,
      'products:read',
      query.company_id,
    );
    if (companyIds && companyIds.length === 0) return { data: [] };
    const rows = await this.repository.listProfiles({
      companyIds,
      channel: query.channel,
    });
    return { data: rows.map(toCostProfile) };
  }

  async getEffectiveProfile(user: AuthUser, query: EffectiveCostProfileQuery) {
    await this.companies.get(user, query.company_id);
    await this.access.assertCompanyPermission(
      user,
      query.company_id,
      'products:read',
    );
    const asOf = query.as_of ? new Date(query.as_of) : new Date();
    const row = await this.repository.findEffectiveProfile(
      query.company_id,
      query.channel,
      asOf,
    );
    if (row) {
      return {
        data: { source: 'profile' as const, profile: toCostProfile(row) },
      };
    }
    const d = defaultCostProfile();
    return {
      data: {
        source: 'default' as const,
        profile: {
          companyId: query.company_id,
          channel: query.channel,
          currency: 'TRY',
          commissionPct: money(String(d.commissionPct)),
          paymentCommissionPct: money(String(d.paymentCommissionPct)),
          transactionFee: money(String(d.transactionFee)),
          lowAmountThreshold: money(String(d.lowAmountThreshold)),
          lowAmountSurcharge: money(String(d.lowAmountSurcharge)),
          returnRatePct: money(String(d.returnRatePct)),
          returnShippingFee:
            d.returnShippingFee === null
              ? null
              : money(String(d.returnShippingFee)),
          penaltyRatePct: money(String(d.penaltyRatePct)),
          penaltyFee: money(String(d.penaltyFee)),
          packagingFee: money(String(d.packagingFee)),
          storageFee: money(String(d.storageFee)),
          adShare: money(String(d.adShare)),
          shippingBrackets: d.shippingBrackets.map((b) => ({
            maxDesi: money(String(b.maxDesi)),
            amount: money(String(b.amount)),
          })),
        },
      },
    };
  }

  async createProfile(user: AuthUser, dto: CreateCostProfileDto) {
    await this.companies.get(user, dto.companyId);
    await this.access.assertCompanyPermission(
      user,
      dto.companyId,
      'products:write',
    );
    assertUniqueBrackets(dto.shippingBrackets);
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : new Date();
    try {
      const created = await this.repository.prisma.$transaction(async (tx) => {
        await this.assertCompanyActive(dto.companyId, tx);
        const row = await this.repository.createProfile(
          tx,
          {
            companyId: dto.companyId,
            channel: dto.channel,
            currency: dto.currency ?? 'TRY',
            validFrom,
            commissionPct: dto.commissionPct,
            paymentCommissionPct: dto.paymentCommissionPct ?? '0',
            transactionFee: dto.transactionFee ?? '0',
            lowAmountThreshold: dto.lowAmountThreshold ?? '0',
            lowAmountSurcharge: dto.lowAmountSurcharge ?? '0',
            returnRatePct: dto.returnRatePct ?? '0',
            returnShippingFee: dto.returnShippingFee ?? null,
            penaltyRatePct: dto.penaltyRatePct ?? '0',
            penaltyFee: dto.penaltyFee ?? '0',
            packagingFee: dto.packagingFee ?? '0',
            storageFee: dto.storageFee ?? '0',
            adShare: dto.adShare ?? '0',
          },
          dto.shippingBrackets ?? [],
        );
        const presented = toCostProfile(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'CostProfile',
            entityId: row.id,
            after: presented,
          },
          tx,
        );
        return presented;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'COST_PROFILE_CONFLICT',
          message:
            'Bu firma, kanal ve geçerlilik tarihi için zaten bir maliyet profili var',
        });
      }
      throw err;
    }
  }

  async updateProfile(user: AuthUser, id: string, dto: UpdateCostProfileDto) {
    assertUniqueBrackets(dto.shippingBrackets);
    try {
      const updated = await this.repository.prisma.$transaction(async (tx) => {
        const existing = await this.repository.findProfile(id, tx);
        if (!existing) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Maliyet profili bulunamadı',
          });
        }
        await this.assertCompanyAccess(
          user,
          existing.companyId,
          'products:write',
          'Maliyet profili bulunamadı',
        );
        await this.assertCompanyActive(existing.companyId, tx);
        const before = toCostProfile(existing);
        const { shippingBrackets, validFrom, ...rest } = dto;
        const data: Prisma.CostProfileUncheckedUpdateInput = {
          ...rest,
          ...(validFrom !== undefined
            ? { validFrom: new Date(validFrom) }
            : {}),
        };
        const row = await this.repository.updateProfile(
          tx,
          id,
          data,
          shippingBrackets,
        );
        const after = toCostProfile(row);
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'CostProfile',
            entityId: id,
            before,
            after,
          },
          tx,
        );
        return after;
      });
      return { data: updated };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'COST_PROFILE_CONFLICT',
          message:
            'Bu firma, kanal ve geçerlilik tarihi için zaten bir maliyet profili var',
        });
      }
      throw err;
    }
  }

  async deleteProfile(user: AuthUser, id: string): Promise<void> {
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findProfile(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Maliyet profili bulunamadı',
        });
      }
      await this.assertCompanyAccess(
        user,
        existing.companyId,
        'products:write',
        'Maliyet profili bulunamadı',
      );
      await this.assertCompanyActive(existing.companyId, tx);
      await this.repository.softDeleteProfile(tx, id);
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'CostProfile',
          entityId: id,
          before: toCostProfile(existing),
        },
        tx,
      );
    });
  }

  // ---- Category Commissions ----

  async listCommissions(query: ListCategoryCommissionsQuery) {
    const rows = await this.repository.listCommissions({
      channel: query.channel,
      categoryId: query.category_id,
    });
    return { data: rows.map(toCategoryCommission) };
  }

  async createCommission(user: AuthUser, dto: CreateCategoryCommissionDto) {
    await this.assertTenantWriter(user);
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : new Date();
    const validTo = dto.validTo ? new Date(dto.validTo) : null;
    assertDateRange(validFrom, validTo);
    const exists = await this.products.hasActiveCategory(dto.categoryId);
    if (!exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Kategori bulunamadı',
      });
    }
    try {
      const created = await this.repository.prisma.$transaction(async (tx) => {
        const row = await this.repository.createCommission(tx, {
          channel: dto.channel,
          categoryId: dto.categoryId,
          rate: dto.rate,
          validFrom,
          validTo,
        });
        const presented = toCategoryCommission(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'CategoryCommission',
            entityId: row.id,
            after: presented,
          },
          tx,
        );
        return presented;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'CATEGORY_COMMISSION_CONFLICT',
          message:
            'Bu kanal, kategori ve geçerlilik tarihi için zaten bir komisyon kaydı var',
        });
      }
      throw err;
    }
  }

  async updateCommission(
    user: AuthUser,
    id: string,
    dto: UpdateCategoryCommissionDto,
  ) {
    await this.assertTenantWriter(user);
    try {
      const updated = await this.repository.prisma.$transaction(async (tx) => {
        const existing = await this.repository.findCommission(id, tx);
        if (!existing) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Kategori komisyonu bulunamadı',
          });
        }
        const nextFrom =
          dto.validFrom !== undefined
            ? new Date(dto.validFrom)
            : existing.validFrom;
        const nextTo =
          dto.validTo !== undefined
            ? dto.validTo === null
              ? null
              : new Date(dto.validTo)
            : existing.validTo;
        assertDateRange(nextFrom, nextTo);
        const before = toCategoryCommission(existing);
        const row = await this.repository.updateCommission(tx, id, {
          ...(dto.rate !== undefined ? { rate: dto.rate } : {}),
          ...(dto.validFrom !== undefined ? { validFrom: nextFrom } : {}),
          ...(dto.validTo !== undefined ? { validTo: nextTo } : {}),
        });
        const after = toCategoryCommission(row);
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'CategoryCommission',
            entityId: id,
            before,
            after,
          },
          tx,
        );
        return after;
      });
      return { data: updated };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'CATEGORY_COMMISSION_CONFLICT',
          message:
            'Bu kanal, kategori ve geçerlilik tarihi için zaten bir komisyon kaydı var',
        });
      }
      throw err;
    }
  }

  async deleteCommission(user: AuthUser, id: string): Promise<void> {
    await this.assertTenantWriter(user);
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findCommission(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kategori komisyonu bulunamadı',
        });
      }
      await this.repository.updateCommission(tx, id, { deletedAt: new Date() });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'CategoryCommission',
          entityId: id,
          before: toCategoryCommission(existing),
        },
        tx,
      );
    });
  }

  // ---- Listing Cost Overrides ----

  async listOverrides(user: AuthUser, query: ListListingOverridesQuery) {
    const companyIds = await this.resolveCompanyFilter(
      user,
      'products:read',
      query.company_id,
    );
    if (companyIds && companyIds.length === 0) return { data: [] };
    const rows = await this.repository.listOverrides({
      companyIds,
      variantId: query.variant_id,
      channel: query.channel,
    });
    return { data: rows.map(toListingOverride) };
  }

  async upsertOverride(user: AuthUser, dto: UpsertListingOverrideDto) {
    const variant = await this.products.findActiveVariantRef(dto.variantId);
    if (!variant) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Varyant bulunamadı',
      });
    }
    await this.assertCompanyAccess(
      user,
      variant.companyId,
      'products:write',
      'Varyant bulunamadı',
    );
    const { variantId, channel, currency, ...fields } = dto;
    const run = () =>
      this.repository.prisma.$transaction(async (tx) => {
        await this.assertCompanyActive(variant.companyId, tx);
        const existing = await this.repository.findActiveOverride(
          variantId,
          channel,
          tx,
        );
        if (existing) {
          const before = toListingOverride(existing);
          const row = await this.repository.updateOverride(tx, existing.id, {
            ...(currency !== undefined ? { currency } : {}),
            ...fields,
          });
          const after = toListingOverride(row);
          await this.audit.record(
            {
              action: 'UPDATE',
              module: MODULE,
              entityType: 'ListingCostOverride',
              entityId: row.id,
              before,
              after,
            },
            tx,
          );
          return after;
        }
        const row = await this.repository.createOverride(tx, {
          companyId: variant.companyId,
          variantId,
          channel,
          currency: currency ?? 'TRY',
          ...fields,
        });
        const after = toListingOverride(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'ListingCostOverride',
            entityId: row.id,
            after,
          },
          tx,
        );
        return after;
      });
    try {
      return { data: await run() };
    } catch (err) {
      // Idempotent retry when two concurrent PUTs race on the active unique index.
      if (isUniqueViolation(err)) {
        return { data: await run() };
      }
      throw err;
    }
  }

  async deleteOverride(user: AuthUser, id: string): Promise<void> {
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findOverride(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Listeleme gider özelleştirmesi bulunamadı',
        });
      }
      await this.assertCompanyAccess(
        user,
        existing.companyId,
        'products:write',
        'Listeleme gider özelleştirmesi bulunamadı',
      );
      await this.assertCompanyActive(existing.companyId, tx);
      await this.repository.updateOverride(tx, id, { deletedAt: new Date() });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'ListingCostOverride',
          entityId: id,
          before: toListingOverride(existing),
        },
        tx,
      );
    });
  }

  // ---- PRF-02: Product Forecast, Order Profit & Profitability Report ----

  private toEngineProfile(
    row: Awaited<ReturnType<ProfitRepository['findEffectiveProfile']>>,
  ): { profile: CostProfile; source: 'profile' | 'default'; currency: string } {
    if (!row) {
      return {
        profile: defaultCostProfile(),
        source: 'default',
        currency: 'TRY',
      };
    }
    const p = toCostProfile(row);
    return {
      source: 'profile',
      currency: p.currency,
      profile: {
        commissionPct: p.commissionPct,
        paymentCommissionPct: p.paymentCommissionPct,
        transactionFee: p.transactionFee,
        shippingBrackets: p.shippingBrackets.map((b) => ({
          maxDesi: b.maxDesi,
          amount: b.amount,
        })),
        lowAmountThreshold: p.lowAmountThreshold,
        lowAmountSurcharge: p.lowAmountSurcharge,
        returnRatePct: p.returnRatePct,
        returnShippingFee: p.returnShippingFee,
        penaltyRatePct: p.penaltyRatePct,
        penaltyFee: p.penaltyFee,
        packagingFee: p.packagingFee,
        storageFee: p.storageFee,
        adShare: p.adShare,
      },
    };
  }

  private toEngineOverrides(
    row: Awaited<ReturnType<ProfitRepository['findActiveOverride']>>,
  ): ListingOverrides {
    if (!row) return {};
    const o = toListingOverride(row);
    return {
      commissionPct: o.commissionPct,
      paymentCommissionPct: o.paymentCommissionPct,
      transactionFee: o.transactionFee,
      shipping: o.shipping,
      lowAmountSurcharge: o.lowAmountSurcharge,
      expectedReturn: o.expectedReturn,
      expectedPenalty: o.expectedPenalty,
      packaging: o.packaging,
      storage: o.storage,
      adShare: o.adShare,
    };
  }

  async calculateProductProfit(
    user: AuthUser,
    variantId: string,
    query: ProductProfitQuery,
  ) {
    const variant = await this.products.profitVariantData(variantId);
    if (!variant) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Varyant bulunamadı',
      });
    }
    await this.assertCompanyAccess(
      user,
      variant.companyId,
      'products:write',
      'Varyant bulunamadı',
    );
    const asOf = query.as_of ? new Date(query.as_of) : new Date();
    const [profileRow, commissionRow, overrideRow] = await Promise.all([
      this.repository.findEffectiveProfile(
        variant.companyId,
        query.channel,
        asOf,
      ),
      variant.categoryId
        ? this.repository.findEffectiveCommission(
            query.channel,
            variant.categoryId,
            asOf,
          )
        : Promise.resolve(null),
      this.repository.findActiveOverride(variant.id, query.channel),
    ]);

    const {
      profile,
      source: profileSource,
      currency,
    } = this.toEngineProfile(profileRow);
    const channelPrice = variant.prices.find(
      (p) => p.channel === query.channel && p.currency === currency,
    );
    const listPrice = variant.prices.find(
      (p) => p.channel === LIST_CHANNEL && p.currency === currency,
    );
    const salePrice =
      query.sale_price ?? channelPrice?.amount ?? listPrice?.amount ?? null;
    const priceSource = query.sale_price
      ? 'input'
      : channelPrice
        ? 'channel'
        : listPrice
          ? 'list'
          : 'none';
    const hasValidCost =
      variant.purchaseCost !== null && variant.costCurrency === currency;

    const result = calculateProfit({
      salePrice,
      purchaseCost: hasValidCost ? variant.purchaseCost : null,
      desi: variant.desi,
      profile,
      categoryCommissionPct: commissionRow ? money(commissionRow.rate) : null,
      overrides: this.toEngineOverrides(overrideRow),
    });

    return {
      data: {
        variantId: variant.id,
        sku: variant.sku,
        productName: variant.productName,
        companyId: variant.companyId,
        channel: query.channel,
        currency,
        salePrice,
        priceSource,
        purchaseCost: hasValidCost ? variant.purchaseCost : null,
        missingCost: !hasValidCost,
        desi: variant.desi,
        profileSource,
        commissionEstimated: true as const,
        costBasis: 'current_purchase_cost' as const,
        result,
      },
    };
  }

  async calculateOrderProfitById(user: AuthUser, orderId: string) {
    const order = await this.orders.findOrderForProfit(orderId);
    if (!order) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sipariş bulunamadı',
      });
    }
    await this.assertCompanyAccess(
      user,
      order.companyId,
      'orders:read',
      'Sipariş bulunamadı',
    );
    await this.assertCompanyAccess(
      user,
      order.companyId,
      'products:write',
      'Sipariş bulunamadı',
    );
    const result = await this.evaluateOrder(order);
    return { data: result };
  }

  /**
   * PH2-03: True Landed Cost of one order stored on the order (net profit, margin) together with
   * the exception it implies. The numbers come from the same engine as the profit reports, so the
   * list column and the report never disagree. Non-negative results with missing purchase costs
   * stay null; losses are still stored because missing costs only deepen a loss.
   */
  async recalculateEconomics(user: AuthUser, orderId: string) {
    const { data } = await this.calculateOrderProfitById(user, orderId);
    if (data.excluded) return { data: { excluded: true as const } };
    const unknown =
      data.missingCostItems > 0 && Number(data.netProfit) >= 0;
    const netProfit = unknown ? null : data.netProfit;
    const profitMargin = unknown ? null : data.marginPct;
    const stored = await this.orders.setEconomics(orderId, {
      netProfit,
      profitMargin,
    });
    return {
      data: {
        excluded: false as const,
        netProfit,
        profitMargin,
        missingCostItems: data.missingCostItems,
        unlinkedItems: data.unlinkedItems,
        exceptionType: stored.exceptionType,
      },
    };
  }

  /**
   * Calculates net profit for the least recently updated orders that still have none. One order at
   * a time through the same path as the single-order button, so access checks and numbers are
   * identical; an order the member may not calculate counts as failed instead of stopping the batch.
   */
  async backfillEconomics(user: AuthUser, limit = 50) {
    const { ids, remaining } = await this.orders.idsMissingEconomics(
      user,
      limit,
    );
    let updated = 0;
    let skipped = 0;
    let missingCost = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        const { data } = await this.recalculateEconomics(user, id);
        if (data.excluded) skipped++;
        else if (data.netProfit === null) missingCost++;
        else updated++;
      } catch {
        failed++;
      }
    }
    return {
      data: {
        processed: ids.length,
        updated,
        skipped,
        missingCost,
        failed,
        remaining: Math.max(remaining - updated, 0),
      },
    };
  }

  /** One query per rule: right for a single order. */
  private directLookup() {
    return {
      profile: async (companyId: string, channel: string, asOf: Date) =>
        this.repository.findEffectiveProfile(companyId, channel, asOf),
      commission: async (channel: string, categoryId: string, asOf: Date) =>
        this.repository.findEffectiveCommission(channel, categoryId, asOf),
      overrides: async (companyId: string, channel: string) =>
        this.repository.listOverrides({ companyIds: [companyId], channel }),
      variants: async (ids: string[]) => this.products.profitVariantsByIds(ids),
    };
  }

  /**
   * OPS-06: for a report over thousands of orders each rule is read once and matched
   * to the order date in memory; variants are loaded up front.
   */
  private async reportLookup(
    orders: { items: { variantId: string | null }[] }[],
  ): Promise<ReturnType<ProfitService['directLookup']>> {
    const all = [
      ...new Set(
        orders.flatMap((o) =>
          o.items.flatMap((i) => (i.variantId === null ? [] : [i.variantId])),
        ),
      ),
    ];
    const variants: Awaited<
      ReturnType<ProductsService['profitVariantsByIds']>
    > = new Map();
    for (let i = 0; i < all.length; i += 5000) {
      const batch = await this.products.profitVariantsByIds(
        all.slice(i, i + 5000),
      );
      for (const [id, variant] of batch) variants.set(id, variant);
    }
    const profiles = memo((key: string) => {
      const [companyId, channel] = key.split('|');
      return this.repository.listProfileVersions(companyId, channel);
    });
    const commissions = memo((key: string) => {
      const [channel, categoryId] = key.split('|');
      return this.repository.listCommissionVersions(channel, categoryId);
    });
    const overrides = memo((key: string) => {
      const [companyId, channel] = key.split('|');
      return this.repository.listOverrides({
        companyIds: [companyId],
        channel,
      });
    });
    return {
      profile: async (companyId, channel, asOf) =>
        (await profiles(`${companyId}|${channel}`)).find(
          (p) => p.validFrom <= asOf,
        ) ?? null,
      commission: async (channel, categoryId, asOf) =>
        (await commissions(`${channel}|${categoryId}`)).find(
          (c) =>
            c.validFrom <= asOf && (c.validTo === null || c.validTo > asOf),
        ) ?? null,
      overrides: (companyId, channel) => overrides(`${companyId}|${channel}`),
      variants: async (ids) =>
        new Map(
          ids.flatMap((id) => {
            const found = variants.get(id);
            return found ? [[id, found] as const] : [];
          }),
        ),
    };
  }

  private async evaluateOrder(
    order: NonNullable<
      Awaited<ReturnType<OrdersService['findOrderForProfit']>>
    >,
    lookup = this.directLookup(),
  ): Promise<OrderProfitResult> {
    const variantIds = [
      ...new Set(
        order.items
          .map((i) => i.variantId)
          .filter((v): v is string => v !== null),
      ),
    ];
    const [profileRow, variantCosts, overrideRows] = await Promise.all([
      lookup.profile(order.companyId, order.channel, order.orderedAt),
      lookup.variants(variantIds),
      variantIds.length > 0
        ? lookup.overrides(order.companyId, order.channel)
        : Promise.resolve([]),
    ]);

    const categoryIds = [
      ...new Set(
        [...variantCosts.values()]
          .map((v) => v.categoryId)
          .filter((c): c is string => c !== null),
      ),
    ];
    const catCommissions = new Map<string, string>();
    await Promise.all(
      categoryIds.map(async (catId) => {
        const row = await lookup.commission(
          order.channel,
          catId,
          order.orderedAt,
        );
        if (row) catCommissions.set(catId, money(row.rate));
      }),
    );

    const overrideMap = new Map<string, ListingOverrides>();
    for (const row of overrideRows) {
      if (variantIds.includes(row.variantId)) {
        overrideMap.set(row.variantId, this.toEngineOverrides(row));
      }
    }

    const { profile, source: profileSource } = this.toEngineProfile(profileRow);
    const approvedReturns = order.returns.flatMap((r) => r.items);

    return calculateOrderProfit(
      {
        id: order.id,
        companyId: order.companyId,
        channel: order.channel,
        status: order.status,
        currency: order.currency,
        discountTotal: order.discountTotal,
        orderedAt: order.orderedAt,
        items: order.items,
        approvedReturns,
      },
      {
        profile,
        profileSource,
        variantCosts,
        categoryCommissions: catCommissions,
        listingOverrides: overrideMap,
      },
    );
  }

  async getProfitReport(user: AuthUser, query: ProfitReportQuery) {
    const from = new Date(`${query.from}T00:00:00+03:00`);
    const toExclusive = new Date(`${query.to}T00:00:00+03:00`);
    toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    if (Number.isNaN(from.getTime()) || Number.isNaN(toExclusive.getTime())) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz tarih',
      });
    }
    const days = (toExclusive.getTime() - from.getTime()) / 86_400_000;
    if (days < 1 || days > 366) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Tarih aralığı en az 1, en çok 366 gün olabilir',
      });
    }

    const [orderScope, costScope] = await Promise.all([
      this.access.companyScope(user, 'orders:read'),
      this.access.companyScope(user, 'products:write'),
    ]);
    let companyIds: string[] | undefined;
    if (orderScope === null && costScope === null) {
      companyIds = query.company_id ? [query.company_id] : undefined;
    } else if (orderScope === null) {
      const allowed = costScope ?? [];
      companyIds = query.company_id
        ? allowed.includes(query.company_id)
          ? [query.company_id]
          : []
        : allowed;
    } else if (costScope === null) {
      companyIds = query.company_id
        ? orderScope.includes(query.company_id)
          ? [query.company_id]
          : []
        : orderScope;
    } else {
      const costSet = new Set(costScope);
      const both = orderScope.filter((id) => costSet.has(id));
      companyIds = query.company_id
        ? both.includes(query.company_id)
          ? [query.company_id]
          : []
        : both;
    }

    if (companyIds && companyIds.length === 0) {
      return {
        data: [],
        meta: {
          from: query.from,
          to: query.to,
          groupBy: query.group_by,
          excludedStatuses: [...PROFIT_EXCLUDED_STATUSES],
          commissionEstimated: true as const,
          costBasis: 'current_purchase_cost' as const,
          totals: [],
        },
      };
    }

    const MAX_ORDERS = 20000;
    const orders = await this.orders.findOrdersForProfitReport({
      companyIds,
      channel: query.channel,
      from,
      toExclusive,
      limit: MAX_ORDERS,
    });
    if (orders.length > MAX_ORDERS) {
      throw new UnprocessableEntityException({
        code: 'REPORT_TOO_LARGE',
        message: `Dönemde ${MAX_ORDERS}'den fazla sipariş var; aralığı veya firmayı daraltın`,
      });
    }

    const results: OrderProfitResult[] = [];
    const lookup = await this.reportLookup(orders);
    for (const order of orders) {
      results.push(await this.evaluateOrder(order, lookup));
    }
    const { rows, totals } = buildProfitReport(results, query.group_by);

    return {
      data: rows,
      meta: {
        from: query.from,
        to: query.to,
        groupBy: query.group_by,
        excludedStatuses: [...PROFIT_EXCLUDED_STATUSES],
        commissionEstimated: true as const,
        costBasis: 'current_purchase_cost' as const,
        totals,
      },
    };
  }
}
