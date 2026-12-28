import { Injectable, NotFoundException } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { AttributesRepository } from './attributes.repository.js';
import type {
  CreateProductDto,
  CreateVariantDto,
  GenerateVariantsDto,
  SetPriceDto,
  ListProductsQuery,
  UpdateProductDto,
  UpdateVariantDto,
  VariantAttributeDto,
} from './catalog.dto.js';
import { conflict, notFound, unavailable } from './catalog.errors.js';
import {
  CatalogRepository,
  type ProductRow,
  toVariant,
  type VariantRow,
} from './catalog.repository.js';
import { catalogWrite, MODULE } from './catalog.tx.js';
import { CHANNEL_PATTERN, LIST_CHANNEL, money } from './pricing.js';
import {
  type AxisValue,
  cartesian,
  combinationCount,
  combinationKey,
  generatedSku,
  MAX_COMBINATIONS,
} from './variant-matrix.js';
import { PlanLimitsService } from '../plan-limits/plan-limits.service.js';

const PRODUCT = 'Product';
const VARIANT = 'ProductVariant';
const PRICE = 'VariantPrice';
const missing = () => notFound('Ürün bulunamadı');
const missingVariant = () => notFound('Varyant bulunamadı');

/** API shape of a product: variants with flattened attributes. */
export const toProduct = (p: ProductRow) => ({
  ...p,
  vatRate: p.vatRate === null ? null : money(p.vatRate),
  variants: p.variants.map((v) => toVariant(v, p.vatRate)),
});

/** Audit shape of the product row (VAT rate as a string, not a Decimal object). */
const auditProduct = (p: ProductRow) => {
  const { variants: _v, ...row } = toProduct(p);
  return row;
};

const assertPriceChannels = (prices: { channel: string }[] = []) => {
  if (new Set(prices.map((p) => p.channel)).size !== prices.length) {
    throw unavailable(
      'PRICE_CHANNEL_DUPLICATE',
      'Bir varyantta aynı kanal için iki fiyat verilmiş',
    );
  }
};

const combinationTaken = () =>
  conflict(
    'VARIANT_COMBINATION_TAKEN',
    'Ürünün başka bir varyantı aynı özellik değerlerini taşıyor',
  );

const asAxis = (a: VariantAttributeDto): AxisValue => ({
  attributeId: a.attributeId,
  valueId: a.valueId,
});

const linkKey = (
  links: { attributeId: string; attributeValueId: string }[],
): string =>
  combinationKey(
    links.map((a) => ({
      attributeId: a.attributeId,
      valueId: a.attributeValueId,
    })),
  );

/**
 * Products and variants of one company. Every access is checked against the
 * member's role in the product's company, read from the database: no role →
 * 404, a role without the permission → 403.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly attributes: AttributesRepository,
    private readonly limits: PlanLimitsService,
  ) {}

  /** SUB-04: inside the write transaction, before a product is created. */
  private async assertProductSlot(tx: PrismaTx): Promise<void> {
    await this.limits.assertCanAdd(tx, 'products', () =>
      tx.product.count({ where: { deletedAt: null } }),
    );
  }

  /** SUB-01: products of the current tenant that are not deleted (plan usage). */
  countActive(): Promise<number> {
    return this.repository.prisma.product.count({ where: { deletedAt: null } });
  }

  /** PRF-01: read-only cross-module check for an active variant and its company. */
  async findActiveVariantRef(
    variantId: string,
  ): Promise<{ id: string; companyId: string; productId: string } | null> {
    return this.repository.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null, product: { deletedAt: null } },
      select: { id: true, companyId: true, productId: true },
    });
  }

  /** PRF-01: read-only cross-module check for an active category. */
  async hasActiveCategory(categoryId: string): Promise<boolean> {
    const row = await this.repository.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });
    return row !== null;
  }

  /** PRF-02: read-only variant cost/desi/price snapshot for product profit forecast. */
  async profitVariantData(variantId: string) {
    const row = await this.repository.prisma.productVariant.findFirst({
      where: { id: variantId, deletedAt: null, product: { deletedAt: null } },
      select: {
        id: true,
        companyId: true,
        productId: true,
        sku: true,
        desi: true,
        purchaseCost: true,
        costCurrency: true,
        product: { select: { name: true, categoryId: true } },
        prices: {
          where: { deletedAt: null },
          select: { channel: true, amount: true, currency: true },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      companyId: row.companyId,
      productId: row.productId,
      sku: row.sku,
      productName: row.product.name,
      categoryId: row.product.categoryId,
      desi: row.desi === null ? null : money(row.desi),
      purchaseCost: row.purchaseCost === null ? null : money(row.purchaseCost),
      costCurrency: row.costCurrency,
      prices: row.prices.map((p) => ({
        channel: p.channel,
        amount: money(p.amount),
        currency: p.currency,
      })),
    };
  }

  /** PRF-02: batch read-only variant cost/desi/category snapshots for order profit calculation. */
  async profitVariantsByIds(variantIds: string[]) {
    if (variantIds.length === 0) {
      return new Map<
        string,
        {
          sku: string;
          productName: string;
          categoryId: string | null;
          desi: string | null;
          purchaseCost: string | null;
          costCurrency: string | null;
        }
      >();
    }
    const rows = await this.repository.prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: {
        id: true,
        sku: true,
        desi: true,
        purchaseCost: true,
        costCurrency: true,
        product: { select: { name: true, categoryId: true } },
      },
    });
    return new Map(
      rows.map((r) => [
        r.id,
        {
          sku: r.sku,
          productName: r.product.name,
          categoryId: r.product.categoryId,
          desi: r.desi === null ? null : money(r.desi),
          purchaseCost: r.purchaseCost === null ? null : money(r.purchaseCost),
          costCurrency: r.costCurrency,
        },
      ]),
    );
  }

  async list(user: AuthUser, q: ListProductsQuery) {
    const scope = await this.access.companyScope(user, 'products:read');
    let companyIds: string[] | undefined;
    if (scope === null) {
      companyIds = q.company_id ? [q.company_id] : undefined;
    } else {
      companyIds = q.company_id
        ? scope.filter((id) => id === q.company_id)
        : scope;
    }
    const { items, total } = await this.repository.findProductPage(
      {
        companyIds,
        status: q.status,
        categoryId: q.category_id,
        brandId: q.brand_id,
        search: q.search || undefined,
      },
      q.page,
      q.per_page,
    );
    return {
      data: items.map(toProduct),
      meta: { page: q.page, per_page: q.per_page, total },
    };
  }

  /** The member's role in the company; a missing company role reads as a missing product. */
  private async assertProductPermission(
    user: AuthUser,
    companyId: string,
    permission: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (error) {
      if (error instanceof NotFoundException) throw missing();
      throw error;
    }
  }

  /** Loads an active product the member may access with `permission`. */
  private async load(
    user: AuthUser,
    id: string,
    permission: string,
    db?: PrismaTx,
  ): Promise<ProductRow> {
    const product = await this.repository.findProduct(id, db);
    if (!product) throw missing();
    await this.assertProductPermission(user, product.companyId, permission);
    return product;
  }

  /**
   * For other catalog services (CAT-06): the product if the member may read it,
   * or, with `write`, change it (company active). Same 404/403 rules as the API.
   */
  accessible(user: AuthUser, id: string, write: boolean, tx: PrismaTx) {
    return write
      ? this.loadForWrite(user, id, tx)
      : this.load(user, id, 'products:read', tx);
  }

  /** Loads a product for a write: its company must also be active (409 COMPANY_INACTIVE). */
  private async loadForWrite(
    user: AuthUser,
    id: string,
    tx: PrismaTx,
  ): Promise<ProductRow> {
    const product = await this.load(user, id, 'products:write', tx);
    await this.assertCompanyActive(product.companyId, tx);
    return product;
  }

  /** The catalog of an inactive company is frozen: readable, not writable. */
  private async assertCompanyActive(companyId: string, tx: PrismaTx) {
    const [active] = await this.companies.activeByIds([companyId], tx);
    if (!active) {
      throw conflict(
        'COMPANY_INACTIVE',
        'Firma pasif; ürünleri değiştirilemez',
      );
    }
  }

  /**
   * For ai-upload (AIU-01/03): the text context of one company's products. The
   * caller checks the member's company permission first.
   */
  async aiContexts(
    companyId: string,
    options: { ids?: string[]; take: number },
  ) {
    const rows = await this.repository.prisma.product.findMany({
      where: {
        companyId,
        deletedAt: null,
        ...(options.ids ? { id: { in: options.ids } } : {}),
      },
      select: {
        id: true,
        name: true,
        description: true,
        category: { select: { name: true } },
        brand: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: options.take,
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      categoryName: r.category?.name,
      brandName: r.brand?.name,
    }));
  }

  /** For ai-upload (AIU-02): active categories a suggestion may point to. */
  categoryRefs(take: number): Promise<{ id: string; name: string }[]> {
    return this.repository.prisma.category.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take,
    });
  }

  /**
   * For ai-upload: applies human-approved AI content. `build` reads the current
   * values and returns the change inside the same SERIALIZABLE transaction, so a
   * concurrent edit cannot be lost. Same 404/403/409 rules as a product PATCH.
   */
  applyAiContent<T>(
    user: AuthUser,
    companyId: string,
    productId: string,
    build: (
      current: {
        id: string;
        name: string;
        description: string | null;
        categoryId: string | null;
      },
      tx: PrismaTx,
    ) => Promise<{
      patch: { name?: string; description?: string; categoryId?: string };
      finish: () => Promise<T>;
    }>,
  ): Promise<T> {
    return catalogWrite(this.repository.prisma, async (tx) => {
      const before = await this.loadForWrite(user, productId, tx);
      if (before.companyId !== companyId) throw missing();
      const { patch, finish } = await build(
        {
          id: before.id,
          name: before.name,
          description: before.description,
          categoryId: before.categoryId,
        },
        tx,
      );
      if (
        patch.categoryId &&
        !(await this.repository.findCategory(patch.categoryId, tx))
      ) {
        throw new NotFoundException({
          code: 'CATEGORY_NOT_FOUND',
          message: 'Kategori bulunamadı',
        });
      }
      await this.repository.updateProduct(tx, productId, patch);
      return finish();
    });
  }

  /**
   * For orders (ORD-02): active variants of one company with the snapshot fields an
   * order line keeps (sku, product name, VAT rate). Unknown, deleted or other-company
   * variants are simply absent. The caller checks the member's order permission.
   */
  async variantsForOrder(companyId: string, ids: string[], tx: PrismaTx) {
    const rows = await tx.productVariant.findMany({
      where: {
        id: { in: ids },
        companyId,
        deletedAt: null,
        product: { deletedAt: null },
      },
      select: {
        id: true,
        sku: true,
        product: { select: { name: true, vatRate: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      sku: r.sku,
      name: r.product.name,
      vatRate: r.product.vatRate,
    }));
  }

  /**
   * For imports (IMP-01): which of these SKUs (case-insensitive) and barcodes already exist
   * in the tenant, soft-deleted variants included (their identifiers are never reused).
   */
  async takenIdentifiers(skus: string[], barcodes: string[]) {
    const rows = await this.repository.prisma.productVariant.findMany({
      where: {
        OR: [
          ...(skus.length
            ? [{ sku: { in: skus, mode: 'insensitive' as const } }]
            : []),
          ...(barcodes.length ? [{ barcode: { in: barcodes } }] : []),
        ],
      },
      select: { sku: true, barcode: true },
    });
    const wanted = new Set(barcodes);
    return {
      skus: new Set(rows.map((r) => r.sku.toLowerCase())),
      barcodes: new Set(
        rows.flatMap((r) =>
          r.barcode && wanted.has(r.barcode) ? [r.barcode] : [],
        ),
      ),
    };
  }

  /**
   * For channel product matching (INT-TY-01a): active variants of one company
   * whose barcode (exact) or SKU (case-insensitive) is in the given lists.
   * Read-only; the caller decides which identifier wins (barcode first).
   */
  async matchVariantsForChannel(
    companyId: string,
    barcodes: string[],
    skus: string[],
  ): Promise<{ id: string; sku: string; barcode: string | null }[]> {
    if (barcodes.length === 0 && skus.length === 0) return [];
    return this.repository.prisma.productVariant.findMany({
      where: {
        companyId,
        deletedAt: null,
        product: { deletedAt: null },
        OR: [
          ...(barcodes.length ? [{ barcode: { in: barcodes } }] : []),
          ...(skus.length
            ? [{ sku: { in: skus, mode: 'insensitive' as const } }]
            : []),
        ],
      },
      select: { id: true, sku: true, barcode: true },
    });
  }

  /**
   * For channel imports (INT-TY-01a): creates a product with plain variants
   * (SKU + barcode, no attributes, no prices) in one company. Status defaults
   * to 'draft' unless the caller specifies 'active'. No user check here:
   * the caller (a sync job started by a user with channels:manage and
   * products:write) is responsible. Audited with `actorUserId`.
   */
  async createFromChannel(
    companyId: string,
    input: {
      name: string;
      vatRate: string | null;
      status?: 'draft' | 'active';
      variants: { sku: string; barcode: string }[];
    },
    actorUserId: string | null,
  ): Promise<{
    id: string;
    variants: { id: string; barcode: string | null }[];
  }> {
    return catalogWrite(this.repository.prisma, async (tx) => {
      await this.assertCompanyActive(companyId, tx);
      await this.assertProductSlot(tx);
      const created = await this.repository.createProduct(
        tx,
        {
          companyId,
          name: input.name,
          vatRate: input.vatRate,
          status: input.status ?? 'draft',
        },
        input.variants,
      );
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: PRODUCT,
          entityId: created.id,
          after: auditProduct(created),
          actorUserId,
        },
        tx,
      );
      for (const v of created.variants) {
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: VARIANT,
            entityId: v.id,
            after: toVariant(v, created.vatRate),
            actorUserId,
          },
          tx,
        );
      }
      return {
        id: created.id,
        variants: created.variants.map((v) => ({
          id: v.id,
          barcode: v.barcode,
        })),
      };
    });
  }

  /**
   * For channel product reads: promotes linked local products that are still
   * 'draft' to 'active' when confirmed active on the channel. Never touches
   * 'archived' products (user choice) or already-active products. Audited.
   */
  async activateDraftsFromChannel(
    companyId: string,
    variantIds: string[],
    actorUserId: string | null,
  ): Promise<number> {
    const ids = [...new Set(variantIds)];
    if (ids.length === 0) return 0;
    return catalogWrite(this.repository.prisma, async (tx) => {
      const drafts = await tx.product.findMany({
        where: {
          companyId,
          deletedAt: null,
          status: 'draft',
          variants: { some: { id: { in: ids }, deletedAt: null } },
        },
        select: { id: true },
      });
      if (drafts.length === 0) return 0;
      let activated = 0;
      for (const draft of drafts) {
        const { count } = await tx.product.updateMany({
          where: {
            id: draft.id,
            companyId,
            deletedAt: null,
            status: 'draft',
          },
          data: { status: 'active' },
        });
        if (count === 1) {
          activated += 1;
          await this.audit.record(
            {
              action: 'UPDATE',
              module: MODULE,
              entityType: PRODUCT,
              entityId: draft.id,
              before: { status: 'draft' },
              after: { status: 'active' },
              actorUserId,
            },
            tx,
          );
        }
      }
      return activated;
    });
  }

  /**
   * For inventory alerts: non-deleted variant ids of non-deleted, non-archived
   * products in the given companies (all companies when undefined). Bulk read.
   */
  async sellableVariantIds(companyIds?: string[]): Promise<string[]> {
    if (companyIds && companyIds.length === 0) return [];
    const rows = await this.repository.prisma.productVariant.findMany({
      where: {
        ...(companyIds ? { companyId: { in: companyIds } } : {}),
        deletedAt: null,
        product: { deletedAt: null, status: { not: 'archived' } },
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /**
   * For channel reads (INT-TY-02a): stores the marketplace's sale price as the
   * variant's price for that channel. No user check (the sync job's starter
   * had channels:manage). Unchanged amounts write nothing. Audited.
   */
  async setPriceFromChannel(
    companyId: string,
    variantId: string,
    channel: string,
    amount: string,
    currency: string,
    actorUserId: string | null,
  ): Promise<'created' | 'updated' | 'unchanged' | 'missing'> {
    return catalogWrite(this.repository.prisma, async (tx) => {
      const variant = await tx.productVariant.findFirst({
        where: {
          id: variantId,
          companyId,
          deletedAt: null,
          product: { deletedAt: null },
        },
        select: { id: true },
      });
      if (!variant) return 'missing';
      const before = await this.repository.findPrice(tx, variantId, channel);
      if (
        before &&
        money(before.amount) === money(amount) &&
        before.currency === currency
      ) {
        return 'unchanged';
      }
      await this.writeChannelPrice(tx, before, {
        variantId,
        channel,
        amount,
        currency,
        actorUserId,
      });
      return before ? 'updated' : 'created';
    });
  }

  /** Writes one channel price and its audit row (system writers with an explicit actor). */
  private async writeChannelPrice(
    tx: PrismaTx,
    before: Awaited<ReturnType<CatalogRepository['findPrice']>>,
    p: {
      variantId: string;
      channel: string;
      amount: string;
      currency: string;
      actorUserId: string | null;
    },
  ): Promise<void> {
    const { variantId, channel, amount, currency, actorUserId } = p;
    let entityId: string;
    if (before) {
      await this.repository.updatePrice(tx, before.id, { amount, currency });
      entityId = before.id;
    } else {
      entityId = (
        await this.repository.createPrice(tx, variantId, {
          channel,
          amount,
          currency,
        })
      ).id;
    }
    await this.audit.record(
      {
        action: before ? 'UPDATE' : 'CREATE',
        module: MODULE,
        entityType: PRICE,
        entityId,
        before: before
          ? {
              variantId,
              channel,
              amount: money(before.amount),
              currency: before.currency,
            }
          : undefined,
        after: { variantId, channel, amount: money(amount), currency },
        actorUserId,
      },
      tx,
    );
  }

  /** AIE-03: the catalog's serializable, retried write transaction. `fn` may run more than once. */
  priceTransaction<T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> {
    return catalogWrite(this.repository.prisma, fn);
  }

  /**
   * AIE-03: list and channel price of the company's sellable (not deleted, not
   * archived) variants, a page at a time ordered by id. No user check.
   */
  async priceBasis(
    companyId: string,
    channel: string,
    take: number,
    afterId?: string,
  ) {
    const rows = await this.repository.prisma.productVariant.findMany({
      where: {
        companyId,
        deletedAt: null,
        product: { deletedAt: null, status: { not: 'archived' } },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      select: {
        id: true,
        prices: {
          where: { channel: { in: [LIST_CHANNEL, channel] }, deletedAt: null },
          select: { channel: true, amount: true, currency: true },
        },
      },
      orderBy: { id: 'asc' },
      take,
    });
    return rows.map((r) => {
      const of = (code: string) => {
        const p = r.prices.find((x) => x.channel === code);
        return p ? { amount: money(p.amount), currency: p.currency } : null;
      };
      return { variantId: r.id, list: of(LIST_CHANNEL), current: of(channel) };
    });
  }

  /**
   * AIE-03: writes an approved rule price inside the caller's `priceTransaction`,
   * only if the variant, its list price and its channel price are still what the
   * suggestion was computed from. No user check (the caller checks products:write).
   */
  async applyRulePrice(
    tx: PrismaTx,
    input: {
      companyId: string;
      variantId: string;
      channel: string;
      listAmount: string;
      currentAmount: string | null;
      currency: string;
      amount: string;
      actorUserId: string;
    },
  ): Promise<'applied' | 'stale'> {
    const { variantId, channel, currency } = input;
    const variant = await tx.productVariant.findFirst({
      where: {
        id: variantId,
        companyId: input.companyId,
        deletedAt: null,
        product: { deletedAt: null, status: { not: 'archived' } },
      },
      select: { id: true },
    });
    if (!variant) return 'stale';
    const list = await this.repository.findPrice(tx, variantId, LIST_CHANNEL);
    const before = await this.repository.findPrice(tx, variantId, channel);
    const same = (price: typeof list, amount: string | null) =>
      price === null
        ? amount === null
        : amount !== null &&
          money(price.amount) === money(amount) &&
          price.currency === currency;
    if (!same(list, input.listAmount) || !same(before, input.currentAmount)) {
      return 'stale';
    }
    await this.writeChannelPrice(tx, before, {
      variantId,
      channel,
      amount: input.amount,
      currency,
      actorUserId: input.actorUserId,
    });
    return 'applied';
  }

  /**
   * INT-TY-02b: the active channel price of each variant of the company
   * (variant id → "123.45"); variants without one are absent. No user check.
   */
  async channelPrices(
    companyId: string,
    variantIds: string[],
    channel: string,
  ): Promise<Map<string, string>> {
    if (variantIds.length === 0) return new Map();
    const rows = await this.repository.prisma.variantPrice.findMany({
      where: {
        variantId: { in: variantIds },
        channel,
        currency: 'TRY',
        deletedAt: null,
        variant: { companyId, deletedAt: null, product: { deletedAt: null } },
      },
      select: { variantId: true, amount: true },
    });
    return new Map(rows.map((r) => [r.variantId, money(r.amount)]));
  }

  /**
   * INT-TY-01b: name, reversible titleSuffix, description and active variant ids
   * of the given active products of a company (for a content push to a marketplace).
   * No user check.
   */
  async contentFor(
    companyId: string,
    productIds: string[],
  ): Promise<
    {
      id: string;
      name: string;
      titleSuffix: string | null;
      description: string | null;
      variantIds: string[];
    }[]
  > {
    if (productIds.length === 0) return [];
    const rows = await this.repository.prisma.product.findMany({
      where: { id: { in: productIds }, companyId, deletedAt: null },
      select: {
        id: true,
        name: true,
        titleSuffix: true,
        description: true,
        variants: {
          where: { deletedAt: null },
          select: { id: true },
          orderBy: { id: 'asc' },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      titleSuffix: r.titleSuffix,
      description: r.description,
      variantIds: r.variants.map((v) => v.id),
    }));
  }

  /**
   * Rule engine (ADD_TITLE_SUFFIX): sellable (non-deleted, non-archived) products
   * of one company with their active variant ids. No user check.
   */
  async productVariantsForRules(
    companyId: string,
  ): Promise<{ id: string; variantIds: string[] }[]> {
    const rows = await this.repository.prisma.product.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: { not: 'archived' },
      },
      select: {
        id: true,
        variants: {
          where: { deletedAt: null },
          select: { id: true },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      variantIds: r.variants.map((v) => v.id),
    }));
  }

  /**
   * Rule engine (ADD_TITLE_SUFFIX): adds `suffix` to evaluated matching products
   * whose title_suffix is currently NULL (never overwrites another rule's suffix),
   * and removes the suffix from evaluated non-matching products only when it was
   * placed by the same `ruleId`. Never modifies `products.name`. Products absent
   * from `evaluatedProductIds` (e.g. no stocked variant) are left untouched.
   * Conditional updates and before/after audit rows run in one transaction.
   */
  async syncTitleSuffix(input: {
    ruleId: string;
    companyId: string;
    suffix: string;
    productIds: string[];
    evaluatedProductIds: string[];
    actorUserId: string;
  }): Promise<{ added: number; removed: number }> {
    const suffix = input.suffix.trim();
    const len = Array.from(suffix).length;
    if (len < 1 || len > 40) return { added: 0, removed: 0 };

    const matching = new Set(input.productIds);
    const evaluated = [...new Set(input.evaluatedProductIds)];
    const toAddIds = [...matching];
    const toRemoveIds = evaluated.filter((id) => !matching.has(id));
    if (toAddIds.length === 0 && toRemoveIds.length === 0) {
      return { added: 0, removed: 0 };
    }

    return catalogWrite(this.repository.prisma, async (tx) => {
      let added = 0;
      let removed = 0;

      if (toAddIds.length > 0) {
        const candidates = await tx.product.findMany({
          where: {
            id: { in: toAddIds },
            companyId: input.companyId,
            deletedAt: null,
            titleSuffix: null,
            titleSuffixRuleId: null,
          },
          select: { id: true },
        });
        for (const row of candidates) {
          const res = await tx.product.updateMany({
            where: {
              id: row.id,
              companyId: input.companyId,
              deletedAt: null,
              titleSuffix: null,
              titleSuffixRuleId: null,
            },
            data: {
              titleSuffix: suffix,
              titleSuffixRuleId: input.ruleId,
            },
          });
          if (res.count === 1) {
            added += 1;
            await this.audit.record(
              {
                action: 'UPDATE',
                module: MODULE,
                entityType: PRODUCT,
                entityId: row.id,
                before: { titleSuffix: null, titleSuffixRuleId: null },
                after: { titleSuffix: suffix, titleSuffixRuleId: input.ruleId },
                actorUserId: input.actorUserId,
              },
              tx,
            );
          }
        }
      }

      if (toRemoveIds.length > 0) {
        const candidates = await tx.product.findMany({
          where: {
            id: { in: toRemoveIds },
            companyId: input.companyId,
            deletedAt: null,
            titleSuffixRuleId: input.ruleId,
            titleSuffix: { not: null },
          },
          select: { id: true, titleSuffix: true },
        });
        for (const row of candidates) {
          const res = await tx.product.updateMany({
            where: {
              id: row.id,
              companyId: input.companyId,
              deletedAt: null,
              titleSuffixRuleId: input.ruleId,
            },
            data: {
              titleSuffix: null,
              titleSuffixRuleId: null,
            },
          });
          if (res.count === 1) {
            removed += 1;
            await this.audit.record(
              {
                action: 'UPDATE',
                module: MODULE,
                entityType: PRODUCT,
                entityId: row.id,
                before: {
                  titleSuffix: row.titleSuffix,
                  titleSuffixRuleId: input.ruleId,
                },
                after: { titleSuffix: null, titleSuffixRuleId: null },
                actorUserId: input.actorUserId,
              },
              tx,
            );
          }
        }
      }

      return { added, removed };
    });
  }

  /** Rule engine: rules that currently have a title suffix on some product. */
  async titleSuffixRuleIds(): Promise<string[]> {
    const rows = await this.repository.prisma.product.findMany({
      where: { titleSuffixRuleId: { not: null } },
      select: { titleSuffixRuleId: true },
      distinct: ['titleSuffixRuleId'],
    });
    return rows.flatMap((r) =>
      r.titleSuffixRuleId ? [r.titleSuffixRuleId] : [],
    );
  }

  /**
   * Rule engine: removes all title suffixes placed by `ruleId` when the rule is
   * deactivated or soft-deleted. Conditional updates and audit rows run in one transaction.
   */
  async clearTitleSuffixForRule(
    ruleId: string,
    actorUserId: string,
  ): Promise<number> {
    return catalogWrite(this.repository.prisma, async (tx) => {
      const rows = await tx.product.findMany({
        where: { titleSuffixRuleId: ruleId },
        select: { id: true, titleSuffix: true },
      });
      let removed = 0;
      for (const row of rows) {
        const res = await tx.product.updateMany({
          where: { id: row.id, titleSuffixRuleId: ruleId },
          data: { titleSuffix: null, titleSuffixRuleId: null },
        });
        if (res.count === 1) {
          removed += 1;
          await this.audit.record(
            {
              action: 'UPDATE',
              module: MODULE,
              entityType: PRODUCT,
              entityId: row.id,
              before: {
                titleSuffix: row.titleSuffix,
                titleSuffixRuleId: ruleId,
              },
              after: { titleSuffix: null, titleSuffixRuleId: null },
              actorUserId,
            },
            tx,
          );
        }
      }
      return removed;
    });
  }

  /**
   * INT-TY-01b-2: everything of the given active products a marketplace listing
   * needs, with the channel price per variant. No user check.
   */
  async listingFor(companyId: string, productIds: string[], channel: string) {
    if (productIds.length === 0) return [];
    const rows = await this.repository.prisma.product.findMany({
      where: {
        id: { in: productIds },
        companyId,
        deletedAt: null,
        status: 'active',
      },
      select: {
        id: true,
        name: true,
        description: true,
        vatRate: true,
        categoryId: true,
        brand: { select: { name: true } },
        variants: {
          where: { deletedAt: null },
          orderBy: { sku: 'asc' },
          select: {
            id: true,
            sku: true,
            barcode: true,
            desi: true,
            attributeValues: {
              select: {
                attributeId: true,
                value: { select: { value: true } },
              },
            },
          },
        },
      },
    });
    const prices = await this.channelPrices(
      companyId,
      rows.flatMap((r) => r.variants.map((v) => v.id)),
      channel,
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      vatRate: r.vatRate === null ? null : r.vatRate.toString(),
      categoryId: r.categoryId,
      brandName: r.brand?.name ?? null,
      variants: r.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        barcode: v.barcode,
        desi: v.desi === null ? null : v.desi.toString(),
        price: prices.get(v.id) ?? null,
        attributeValues: v.attributeValues.map((a) => ({
          attributeId: a.attributeId,
          value: a.value.value,
        })),
      })),
    }));
  }

  /**
   * For exports (IMP-04): one row per active variant of active products in the given
   * companies (all when undefined), with its list price. Caller checks products:read.
   */
  async exportRows(companyIds: string[] | undefined, limit: number) {
    const rows = await this.repository.prisma.productVariant.findMany({
      where: {
        deletedAt: null,
        product: { deletedAt: null },
        ...(companyIds ? { companyId: { in: companyIds } } : {}),
      },
      select: {
        sku: true,
        barcode: true,
        companyId: true,
        product: { select: { name: true, vatRate: true } },
        prices: {
          where: { channel: 'list', deletedAt: null },
          select: { amount: true, currency: true },
        },
      },
      orderBy: [{ product: { name: 'asc' } }, { sku: 'asc' }],
      take: limit + 1,
    });
    return rows.map((r) => ({
      name: r.product.name,
      sku: r.sku,
      barcode: r.barcode,
      vatRate: r.product.vatRate === null ? null : r.product.vatRate.toFixed(0),
      price: r.prices[0]
        ? { amount: money(r.prices[0].amount), currency: r.prices[0].currency }
        : null,
    }));
  }

  /** For inventory lists: SKU and product name of variants (deleted ones included). */
  async variantLabels(
    ids: string[],
  ): Promise<Map<string, { sku: string; name: string; companyId: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.repository.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        sku: true,
        companyId: true,
        product: { select: { name: true } },
      },
    });
    return new Map(
      rows.map((r) => [
        r.id,
        { sku: r.sku, name: r.product.name, companyId: r.companyId },
      ]),
    );
  }

  /** PH2: barcodes of variants (null when a variant has none). */
  async barcodes(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const rows = await this.repository.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: { id: true, barcode: true },
    });
    return new Map(rows.map((r) => [r.id, r.barcode]));
  }

  /** PH2: per-variant safety stock (units never offered to channels). */
  async safetyStocks(
    ids: string[],
    db?: PrismaTx,
  ): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const client = (db ?? this.repository.prisma) as PrismaTx;
    const rows = await client.productVariant.findMany({
      where: { id: { in: ids } },
      select: { id: true, safetyStock: true },
    });
    return new Map(rows.map((r) => [r.id, r.safetyStock]));
  }

  /** Rule engine: batch read of variant volumetric weight (desi); null when not set. */
  async variantDesis(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const rows = await this.repository.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: { id: true, desi: true },
    });
    return new Map(
      rows.map((r) => [r.id, r.desi === null ? null : money(r.desi)]),
    );
  }

  async get(user: AuthUser, id: string) {
    return { data: toProduct(await this.load(user, id, 'products:read')) };
  }

  /** Category and brand must exist in the tenant and not be soft-deleted. */
  private async assertLinks(
    tx: PrismaTx,
    links: { categoryId?: string | null; brandId?: string | null },
  ) {
    if (
      links.categoryId &&
      !(await this.repository.findCategory(links.categoryId, tx))
    ) {
      throw unavailable(
        'CATEGORY_UNAVAILABLE',
        'Kategori bulunamadı veya silinmiş',
      );
    }
    if (
      links.brandId &&
      !(await this.repository.findBrand(links.brandId, tx))
    ) {
      throw unavailable('BRAND_UNAVAILABLE', 'Marka bulunamadı veya silinmiş');
    }
  }

  /**
   * Each attribute at most once per set (422 ATTRIBUTE_DUPLICATE); each value
   * active, of an active attribute and of the attribute named with it
   * (422 ATTRIBUTE_UNAVAILABLE). Returns the display text of each value by id.
   */
  private async assertAttributes(
    tx: PrismaTx,
    sets: AxisValue[][],
  ): Promise<Map<string, string>> {
    for (const set of sets) {
      if (new Set(set.map((a) => a.attributeId)).size !== set.length) {
        throw unavailable(
          'ATTRIBUTE_DUPLICATE',
          'Aynı özellik birden fazla kez verilmiş',
        );
      }
    }
    const ids = [...new Set(sets.flat().map((a) => a.valueId))];
    if (ids.length === 0) return new Map();
    const found = await this.attributes.findActiveValues(tx, ids);
    const byId = new Map(found.map((v) => [v.id, v]));
    for (const a of sets.flat()) {
      if (byId.get(a.valueId)?.attributeId !== a.attributeId) {
        throw unavailable(
          'ATTRIBUTE_UNAVAILABLE',
          'Özellik veya değer bulunamadı, silinmiş ya da değer bu özelliğe ait değil',
        );
      }
    }
    return new Map(found.map((v) => [v.id, v.value]));
  }

  /**
   * Attribute sets must be unique among the product's active variants. `sets`
   * are the new/changed variants (excludeId: the variant being changed). Only
   * variants that have attributes take part; plain variants never collide.
   */
  private async assertCombinationsFree(
    tx: PrismaTx,
    productId: string | null,
    sets: { values: AxisValue[]; excludeId?: string }[],
  ) {
    const taken = new Set<string>();
    if (productId) {
      const exclude = new Set(sets.map((s) => s.excludeId).filter(Boolean));
      for (const v of await this.repository.findVariantCombinations(
        tx,
        productId,
      )) {
        if (exclude.has(v.id)) continue;
        const key = linkKey(v.attributeValues);
        if (key) taken.add(key);
      }
    }
    for (const s of sets) {
      const key = combinationKey(s.values);
      if (!key) continue;
      if (taken.has(key)) throw combinationTaken();
      taken.add(key);
    }
  }

  async create(user: AuthUser, dto: CreateProductDto) {
    // Role in the target company first (404/403), then that it exists here.
    await this.access.assertCompanyPermission(
      user,
      dto.companyId,
      'products:write',
    );
    await this.companies.get(user, dto.companyId);
    const { variants, ...fields } = dto;
    const product = await catalogWrite(this.repository.prisma, async (tx) => {
      await this.assertCompanyActive(dto.companyId, tx);
      await this.assertProductSlot(tx);
      await this.assertLinks(tx, fields);
      variants.forEach((v) => assertPriceChannels(v.prices));
      const sets = variants.map((v) => (v.attributes ?? []).map(asAxis));
      await this.assertAttributes(tx, sets);
      await this.assertCombinationsFree(
        tx,
        null,
        sets.map((values) => ({ values })),
      );
      const created = await this.repository.createProduct(tx, fields, variants);
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: PRODUCT,
          entityId: created.id,
          after: auditProduct(created),
        },
        tx,
      );
      for (const v of created.variants) {
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: VARIANT,
            entityId: v.id,
            after: toVariant(v, created.vatRate),
          },
          tx,
        );
      }
      return created;
    });
    return { data: toProduct(product) };
  }

  async update(user: AuthUser, id: string, dto: UpdateProductDto) {
    const product = await catalogWrite(this.repository.prisma, async (tx) => {
      const before = await this.loadForWrite(user, id, tx);
      await this.assertLinks(tx, dto);
      const after = await this.repository.updateProduct(tx, id, dto);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: PRODUCT,
          entityId: id,
          before: auditProduct(before),
          after: auditProduct(after),
        },
        tx,
      );
      return after;
    });
    return { data: toProduct(product) };
  }

  /** Soft-deletes the product and its active variants. SKUs/barcodes stay reserved. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await catalogWrite(this.repository.prisma, async (tx) => {
      const before = await this.loadForWrite(user, id, tx);
      const deletedAt = new Date();
      for (const v of before.variants) {
        await this.repository.updateVariant(tx, v.id, { deletedAt });
        await this.audit.record(
          {
            action: 'DELETE',
            module: MODULE,
            entityType: VARIANT,
            entityId: v.id,
            before: toVariant(v, before.vatRate),
          },
          tx,
        );
      }
      await this.repository.updateProduct(tx, id, { deletedAt });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: PRODUCT,
          entityId: id,
          before: auditProduct(before),
        },
        tx,
      );
    });
  }

  // ---- variants ----

  async addVariant(user: AuthUser, productId: string, dto: CreateVariantDto) {
    const variant = await catalogWrite(this.repository.prisma, async (tx) => {
      const product = await this.loadForWrite(user, productId, tx);
      assertPriceChannels(dto.prices);
      const values = (dto.attributes ?? []).map(asAxis);
      await this.assertAttributes(tx, [values]);
      await this.assertCombinationsFree(tx, productId, [{ values }]);
      const created = toVariant(
        await this.repository.createVariant(tx, product, dto),
        product.vatRate,
      );
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: VARIANT,
          entityId: created.id,
          after: created,
        },
        tx,
      );
      return created;
    });
    return { data: variant };
  }

  async updateVariant(
    user: AuthUser,
    productId: string,
    id: string,
    dto: UpdateVariantDto,
  ) {
    const variant = await catalogWrite(this.repository.prisma, async (tx) => {
      const product = await this.loadForWrite(user, productId, tx);
      const row = await this.repository.findVariant(productId, id, tx);
      if (!row) throw missingVariant();
      const before = toVariant(row, product.vatRate);
      const { attributes, ...fields } = dto;
      if (attributes?.length) {
        const changed = attributes.map(asAxis);
        await this.assertAttributes(tx, [changed]);
        const merged = new Map<string, AxisValue>(
          before.attributes.map((a) => [
            a.attributeId,
            { attributeId: a.attributeId, valueId: a.valueId },
          ]),
        );
        for (const a of changed) merged.set(a.attributeId, a);
        await this.assertCombinationsFree(tx, productId, [
          { values: [...merged.values()], excludeId: id },
        ]);
        await this.repository.setVariantAttributes(tx, id, changed);
      }
      await this.repository.updateVariant(tx, id, fields);
      const after = toVariant(
        (await this.repository.findVariant(productId, id, tx)) as VariantRow,
        product.vatRate,
      );
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: VARIANT,
          entityId: id,
          before,
          after,
        },
        tx,
      );
      return after;
    });
    return { data: variant };
  }

  /** Soft delete. The last active variant cannot go: delete the product instead. */
  async removeVariant(
    user: AuthUser,
    productId: string,
    id: string,
  ): Promise<void> {
    await catalogWrite(this.repository.prisma, async (tx) => {
      await this.loadForWrite(user, productId, tx);
      const row = await this.repository.findVariant(productId, id, tx);
      if (!row) throw missingVariant();
      const before = toVariant(row);
      if ((await this.repository.countVariants(tx, productId)) <= 1) {
        throw conflict(
          'LAST_VARIANT',
          'Ürünün son varyantı silinemez; ürünü silin veya arşivleyin',
        );
      }
      await this.repository.updateVariant(tx, id, { deletedAt: new Date() });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: VARIANT,
          entityId: id,
          before,
        },
        tx,
      );
    });
  }

  /**
   * Creates one variant per combination of the axis values (cartesian product,
   * axis order kept). Combinations an active variant already has are skipped.
   * One transaction: a SKU conflict creates nothing.
   */
  async generateVariants(
    user: AuthUser,
    productId: string,
    dto: GenerateVariantsDto,
  ) {
    const axisIds = dto.axes.map((a) => a.attributeId);
    if (new Set(axisIds).size !== axisIds.length) {
      throw unavailable(
        'ATTRIBUTE_DUPLICATE',
        'Aynı özellik birden fazla eksen olarak verilmiş',
      );
    }
    const axes: AxisValue[][] = dto.axes.map((a) =>
      a.valueIds.map((valueId) => ({ attributeId: a.attributeId, valueId })),
    );
    if (combinationCount(axes) > MAX_COMBINATIONS) {
      throw unavailable(
        'TOO_MANY_COMBINATIONS',
        `En çok ${MAX_COMBINATIONS} kombinasyon üretilebilir`,
      );
    }
    const result = await catalogWrite(this.repository.prisma, async (tx) => {
      const product = await this.loadForWrite(user, productId, tx);
      // Each value checked on its own: one axis holds many values of one attribute.
      const labels = await this.assertAttributes(
        tx,
        axes.flat().map((v) => [v]),
      );
      const existing = new Set(
        (await this.repository.findVariantCombinations(tx, productId)).map(
          (v) => linkKey(v.attributeValues),
        ),
      );
      const created: ReturnType<typeof toVariant>[] = [];
      let skipped = 0;
      for (const combo of cartesian(axes)) {
        if (existing.has(combinationKey(combo))) {
          skipped++;
          continue;
        }
        const sku = generatedSku(
          dto.skuPrefix,
          combo.map((a) => labels.get(a.valueId) ?? ''),
        );
        const variant = toVariant(
          await this.repository.createVariant(tx, product, {
            sku,
            attributes: combo,
          }),
          product.vatRate,
        );
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: VARIANT,
            entityId: variant.id,
            after: variant,
          },
          tx,
        );
        created.push(variant);
      }
      return { created, skipped };
    });
    return { data: result };
  }

  // ---- prices (CAT-05) ----

  private async loadVariantForWrite(
    user: AuthUser,
    productId: string,
    variantId: string,
    channel: string,
    tx: PrismaTx,
  ) {
    // An invalid channel code cannot name a price: 404 like a missing one.
    if (channel.length > 50 || !CHANNEL_PATTERN.test(channel)) {
      throw notFound('Fiyat bulunamadı');
    }
    const product = await this.loadForWrite(user, productId, tx);
    const variant = await this.repository.findVariant(productId, variantId, tx);
    if (!variant) throw missingVariant();
    return product;
  }

  /** Sets the variant's price in one channel ("list" = list price); creates it when missing. */
  async setPrice(
    user: AuthUser,
    productId: string,
    variantId: string,
    channel: string,
    dto: SetPriceDto,
  ) {
    const variant = await catalogWrite(this.repository.prisma, async (tx) => {
      const product = await this.loadVariantForWrite(
        user,
        productId,
        variantId,
        channel,
        tx,
      );
      const before = await this.repository.findPrice(tx, variantId, channel);
      const after = { channel, amount: dto.amount, currency: dto.currency };
      let entityId: string;
      if (before) {
        await this.repository.updatePrice(tx, before.id, {
          amount: dto.amount,
          currency: dto.currency,
        });
        entityId = before.id;
      } else {
        entityId = (await this.repository.createPrice(tx, variantId, after)).id;
      }
      await this.audit.record(
        {
          action: before ? 'UPDATE' : 'CREATE',
          module: MODULE,
          entityType: PRICE,
          entityId,
          before: before
            ? {
                variantId,
                channel,
                amount: money(before.amount),
                currency: before.currency,
              }
            : undefined,
          after: { variantId, ...after, amount: money(dto.amount) },
        },
        tx,
      );
      return toVariant(
        (await this.repository.findVariant(
          productId,
          variantId,
          tx,
        )) as VariantRow,
        product.vatRate,
      );
    });
    return { data: variant };
  }

  async removePrice(
    user: AuthUser,
    productId: string,
    variantId: string,
    channel: string,
  ): Promise<void> {
    await catalogWrite(this.repository.prisma, async (tx) => {
      await this.loadVariantForWrite(user, productId, variantId, channel, tx);
      const before = await this.repository.findPrice(tx, variantId, channel);
      if (!before) throw notFound('Fiyat bulunamadı');
      await this.repository.updatePrice(tx, before.id, {
        deletedAt: new Date(),
      });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: PRICE,
          entityId: before.id,
          before: {
            variantId,
            channel,
            amount: money(before.amount),
            currency: before.currency,
          },
        },
        tx,
      );
    });
  }
}
