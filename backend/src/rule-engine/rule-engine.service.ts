import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { AutomationsService } from '../automations/automations.service.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  carrierCode,
  type TrendyolCarrierCode,
} from '../channels/trendyol-carriers.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { EInvoiceService } from '../e-invoice/e-invoice.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  catalogStockLimit,
  evaluate,
  parseRaisePercent,
  parseTitleSuffix,
  simulate,
  validateRuleShape,
  type Action,
  type Condition,
  type EngineRule,
  type Facts,
} from '../ops-engines/rules-engine.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { CreateRuleEngineRuleDto } from './rule-engine.dto.js';

export const READ = 'orders:read';
/** Rules change how orders are held and routed, so only a tenant-level order writer edits them. */
export const WRITE = 'orders:write';
const CATALOG_WRITE = 'products:write';
const STOCK_PAGE = 500;

const MODULE = 'rule-engine';
const ENTITY = 'RuleEngineRule';
const EXCEPTION_NOTE_MAX = 500;
const ACTION_TAKEN_MAX = 200;
const ORDER_SUPPORTED_ACTIONS = new Set<Action['type']>([
  'FLAG_EXCEPTION',
  'HOLD_INVOICE',
  'SET_CARRIER',
]);
const CATALOG_ACTIONS = new Set<Action['type']>([
  'RAISE_PRICE_PERCENT',
  'ADD_TITLE_SUFFIX',
]);

/** Carrier code of a SET_CARRIER action; null when Trendyol has no such carrier. */
const ruleCarrier = (a: Action): TrendyolCarrierCode | null =>
  typeof a.carrier === 'string' ? carrierCode(a.carrier) : null;

/** Cuts by code point: a split emoji is not valid text for PostgreSQL. */
const cut = (text: string, max: number) =>
  Array.from(text).slice(0, max).join('');

/** Rolls back one order's flag or invoice hold when a parallel apply already handled these rules. */
class AlreadyHandled extends Error {}

function flagNote(action: Action, ruleName: string): string {
  const raw =
    typeof action.note === 'string' && action.note.trim().length > 0
      ? action.note.trim()
      : ruleName;
  return cut(raw, EXCEPTION_NOTE_MAX);
}

/** Same four rules the PH2-01 migration seeds for existing tenants (seeded OFF). */
export const STARTER_RULES = [
  {
    name: 'Zararına Satış Koruması',
    category: 'FINANCE',
    priority: 1,
    conditions: [{ field: 'profit_margin', operator: '<', value: 10 }],
    actions: [
      { type: 'HOLD_INVOICE' },
      { type: 'FLAG_EXCEPTION', note: 'Marj < %10' },
    ],
  },
  {
    name: 'Akıllı Kargo Birleştirme',
    category: 'SHIPPING',
    priority: 2,
    conditions: [
      { field: 'same_customer_orders_2h', operator: '>=', value: 2 },
    ],
    actions: [
      {
        type: 'FLAG_EXCEPTION',
        note: 'Aynı müşteriden 2 saat içinde 2. sipariş: tek pakette birleştir',
      },
    ],
  },
  {
    name: 'Ağır Desi Kargo Yönlendirme',
    category: 'SHIPPING',
    priority: 3,
    conditions: [{ field: 'desi', operator: '>', value: 10 }],
    actions: [{ type: 'SET_CARRIER', carrier: 'Yurtiçi Kargo' }],
  },
  {
    name: 'Kritik Stok Fiyat & Başlık Kuralı',
    category: 'CATALOG',
    priority: 4,
    conditions: [{ field: 'atp_stock', operator: '<', value: 5 }],
    actions: [
      { type: 'RAISE_PRICE_PERCENT', value: 10 },
      { type: 'ADD_TITLE_SUFFIX', value: 'Son Ürünler' },
    ],
  },
] as const;

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Kural bulunamadı' });

const view = (r: {
  id: string;
  companyId: string | null;
  name: string;
  category: string;
  isActive: boolean;
  priority: number;
  conditionsJson: Prisma.JsonValue;
  actionsJson: Prisma.JsonValue;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: r.id,
  companyId: r.companyId,
  name: r.name,
  category: r.category,
  isActive: r.isActive,
  priority: r.priority,
  conditions: r.conditionsJson,
  actions: r.actionsJson,
  isSystem: r.isSystem,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

@Injectable()
export class RuleEngineService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly invoices: EInvoiceService,
    private readonly automations: AutomationsService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
    private readonly companies: CompaniesService,
  ) {}

  private async assertWriter(user: AuthUser) {
    if (!(await this.access.hasTenantPermission(user.sub, WRITE)))
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Kural yönetimi için yetkiniz yok',
      });
  }

  /** The starter rules of a tenant that never had them; the unique index makes this idempotent. */
  private async ensureStarterRules() {
    const tenantId = TenantContext.requireTenantId();
    const have = await this.prisma.ruleEngineRule.count({
      where: { isSystem: true },
    });
    if (have > 0) return;
    await this.prisma.ruleEngineRule.createMany({
      data: STARTER_RULES.map((r) => ({
        tenantId,
        name: r.name,
        category: r.category,
        priority: r.priority,
        // Seeded OFF: they hold invoices and change prices, so the owner switches them on.
        isActive: false,
        isSystem: true,
        conditionsJson: r.conditions as unknown as Prisma.InputJsonValue,
        actionsJson: r.actions as unknown as Prisma.InputJsonValue,
      })),
      skipDuplicates: true,
    });
  }

  async list() {
    await this.ensureStarterRules();
    const rows = await this.prisma.ruleEngineRule.findMany({
      where: { deletedAt: null },
      orderBy: [{ priority: 'asc' }, { name: 'asc' }],
      take: 200,
    });
    return { data: rows.map(view) };
  }

  async create(user: AuthUser, dto: CreateRuleEngineRuleDto) {
    await this.assertWriter(user);
    const problem = validateRuleShape(dto.conditions, dto.actions);
    if (problem)
      throw new BadRequestException({ code: 'INVALID_RULE', message: problem });
    const tenantId = TenantContext.requireTenantId();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.ruleEngineRule.create({
        data: {
          tenantId,
          companyId: dto.companyId ?? null,
          name: dto.name.trim(),
          category: dto.category,
          priority: dto.priority ?? 10,
          isActive: dto.isActive ?? true,
          conditionsJson: dto.conditions as Prisma.InputJsonValue,
          actionsJson: dto.actions as Prisma.InputJsonValue,
          createdBy: user.sub,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: created.id,
          after: view(created),
        },
        tx,
      );
      return created;
    });
    return { data: view(row) };
  }

  async toggle(user: AuthUser, id: string) {
    await this.assertWriter(user);
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.ruleEngineRule.findFirst({
        where: { id, deletedAt: null },
      });
      if (!current) throw notFound();
      const updated = await tx.ruleEngineRule.update({
        where: { id },
        data: { isActive: !current.isActive, updatedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: id,
          before: { isActive: current.isActive },
          after: { isActive: updated.isActive },
        },
        tx,
      );
      return updated;
    });
    if (!row.isActive) {
      await this.automations.deactivateBySourceRule(id, user.sub);
      await this.products.clearTitleSuffixForRule(id, user.sub);
    }
    return { data: view(row) };
  }

  /** Soft delete: logs keep pointing at the rule. Starter rules are switched off, not removed. */
  async remove(user: AuthUser, id: string) {
    await this.assertWriter(user);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.ruleEngineRule.findFirst({
        where: { id, deletedAt: null },
      });
      if (!current) throw notFound();
      if (current.isSystem)
        throw new BadRequestException({
          code: 'SYSTEM_RULE',
          message: 'Hazır kural silinemez, kapatabilirsiniz',
        });
      await tx.ruleEngineRule.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false, updatedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: ENTITY,
          entityId: id,
          before: view(current),
        },
        tx,
      );
    });
    await this.automations.deactivateBySourceRule(id, user.sub);
    await this.products.clearTitleSuffixForRule(id, user.sub);
  }

  /** Dry run over the member's latest 20 orders. Reads only: no rule, order or log is written. */
  async simulate(user: AuthUser) {
    await this.ensureStarterRules();
    const [rows, orders] = await Promise.all([
      this.prisma.ruleEngineRule.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ priority: 'asc' }, { name: 'asc' }],
        take: 200,
      }),
      this.orders.recentForRules(user, 20),
    ]);
    const rules: EngineRule[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category as EngineRule['category'],
      isActive: r.isActive,
      priority: r.priority,
      companyId: r.companyId,
      conditions: r.conditionsJson as unknown as Condition[],
      actions: r.actionsJson as unknown as Action[],
    }));
    const lines = simulate(
      rules,
      orders.map((o) => ({
        id: o.id,
        label: o.label,
        companyId: o.companyId,
        facts: o.facts as Facts,
      })),
    );
    return {
      data: {
        rules: rules.length,
        orders: orders.length,
        lines,
        note: 'Desi, siparişteki her varyantın desisi girilmişse hesaplanır. ATP stok kuralları siparişte eşleşmez; Şimdi uygula ile kataloğa uygulanır.',
      },
    };
  }

  /**
   * Manually applies active rules to the latest 100 unshipped orders (FLAG_EXCEPTION,
   * HOLD_INVOICE) and to catalog stock (RAISE_PRICE_PERCENT as pending automation
   * suggestions, ADD_TITLE_SUFFIX as reversible products.title_suffix).
   * Never mutates order status, stock, prices, product names, totals, issued invoices,
   * carriers, or marketplaces; HOLD_INVOICE only sets a local hold that blocks future
   * sales-invoice issuance until released.
   * FLAG_EXCEPTION and HOLD_INVOICE run independently and deduplicate per action via
   * rule_engine_logs. Catalog actions run only for single-condition `atp_stock < / <= N`
   * (int >= 1) rules with valid values; other catalog rule shapes or invalid params are
   * counted once per rule in `unsupportedActions` (not per order). SET_CARRIER only writes a
   * local suggestion on open Trendyol orders; an unknown carrier counts as unsupported. Requires tenant `products:write` before any
   * write when an active catalog action will run.
   */
  async apply(user: AuthUser) {
    await this.assertWriter(user);
    await this.ensureStarterRules();
    const tenantId = TenantContext.requireTenantId();
    const rows = await this.prisma.ruleEngineRule.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ priority: 'asc' }, { name: 'asc' }],
      take: 200,
    });
    const rules: EngineRule[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category as EngineRule['category'],
      isActive: r.isActive,
      priority: r.priority,
      companyId: r.companyId,
      conditions: r.conditionsJson as unknown as Condition[],
      actions: r.actionsJson as unknown as Action[],
    }));

    type CatalogPlan =
      | {
          kind: 'price';
          rule: EngineRule;
          threshold: number;
          percent: string;
        }
      | {
          kind: 'suffix';
          rule: EngineRule;
          threshold: number;
          suffix: string;
        };

    const catalogPlans: CatalogPlan[] = [];
    let unsupportedActions = 0;

    for (const rule of rules) {
      const catalogActions = rule.actions.filter((a) =>
        CATALOG_ACTIONS.has(a.type),
      );
      if (catalogActions.length === 0) continue;
      const limit = catalogStockLimit(rule);
      if (limit === null) {
        unsupportedActions += catalogActions.length;
        continue;
      }
      for (const action of catalogActions) {
        if (action.type === 'RAISE_PRICE_PERCENT') {
          const percent = parseRaisePercent(action.value);
          if (percent === null) {
            unsupportedActions += 1;
            continue;
          }
          catalogPlans.push({
            kind: 'price',
            rule,
            threshold: limit,
            percent,
          });
        } else if (action.type === 'ADD_TITLE_SUFFIX') {
          const suffix = parseTitleSuffix(action.value);
          if (suffix === null) {
            unsupportedActions += 1;
            continue;
          }
          catalogPlans.push({
            kind: 'suffix',
            rule,
            threshold: limit,
            suffix,
          });
        }
      }
    }

    // Check products:write before anything is written (orders or catalog).
    if (catalogPlans.length > 0) {
      if (!(await this.access.hasTenantPermission(user.sub, CATALOG_WRITE))) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Katalog kurallarını uygulamak için ürün yazma yetkiniz yok',
        });
      }
    }

    // Leftovers of rules whose own cleanup failed when they were switched off or deleted.
    await this.cleanInactiveSources(user);

    const recent = await this.orders.recentForRules(user, 100, WRITE, {
      unshippedOnly: true,
    });
    const orders = recent.filter((o) => o.unshipped);

    const existingLogs =
      orders.length > 0 && rules.length > 0
        ? await this.prisma.ruleEngineLog.findMany({
            where: {
              entityType: 'ORDER',
              isDryRun: false,
              ruleId: { in: rules.map((r) => r.id) },
              entityId: { in: orders.map((o) => o.id) },
            },
            select: { ruleId: true, entityId: true, actionTaken: true },
          })
        : [];
    const flaggedLogs = new Set(
      existingLogs
        .filter((l) => l.actionTaken?.startsWith('FLAG_EXCEPTION'))
        .map((l) => `${l.ruleId}:${l.entityId}`),
    );
    const heldLogs = new Set(
      existingLogs
        .filter((l) => l.actionTaken?.startsWith('HOLD_INVOICE'))
        .map((l) => `${l.ruleId}:${l.entityId}`),
    );

    const carrierLogs = new Set(
      existingLogs
        .filter((l) => l.actionTaken?.startsWith('SET_CARRIER'))
        .map((l) => `${l.ruleId}:${l.entityId}`),
    );

    let flagged = 0;
    let alreadyFlagged = 0;
    let skippedByLog = 0;
    let held = 0;
    let carriersSuggested = 0;

    for (const o of orders) {
      const hits = evaluate(rules, o.facts as Facts, undefined, o.companyId);
      for (const hit of hits) {
        unsupportedActions += hit.actions.filter(
          (a) =>
            (!ORDER_SUPPORTED_ACTIONS.has(a.type) &&
              !CATALOG_ACTIONS.has(a.type)) ||
            (a.type === 'SET_CARRIER' && ruleCarrier(a) === null),
        ).length;
      }

      const flags = hits.flatMap((hit) => {
        const action = hit.actions.find((a) => a.type === 'FLAG_EXCEPTION');
        return action ? [{ ...hit, note: flagNote(action, hit.ruleName) }] : [];
      });
      if (flags.length > 0) {
        if (o.exceptionType !== null) {
          alreadyFlagged += 1;
        } else {
          const fresh = flags.filter(
            (f) => !flaggedLogs.has(`${f.ruleId}:${o.id}`),
          );
          if (fresh.length === 0) {
            skippedByLog += 1;
          } else {
            const result = await this.flagOrder(tenantId, o.id, fresh);
            if (result === 'flagged') flagged += 1;
            else if (result === 'handled') skippedByLog += 1;
            else alreadyFlagged += 1;
          }
        }
      }

      const holds = hits.flatMap((hit) => {
        const hasHold = hit.actions.some((a) => a.type === 'HOLD_INVOICE');
        return hasHold
          ? [{ ...hit, note: cut(hit.ruleName, EXCEPTION_NOTE_MAX) }]
          : [];
      });
      if (holds.length > 0 && !o.invoiceHoldAt && !o.invoiced) {
        const freshHolds = holds.filter(
          (h) => !heldLogs.has(`${h.ruleId}:${o.id}`),
        );
        if (freshHolds.length > 0) {
          const result = await this.holdOrder(tenantId, o.id, freshHolds);
          if (result === 'held') held += 1;
        }
      }

      // Only a local suggestion: the change goes to Trendyol when a user confirms it on the order.
      const carriers = hits.flatMap((hit) => {
        const action = hit.actions.find((a) => a.type === 'SET_CARRIER');
        const code = action ? ruleCarrier(action) : null;
        return code
          ? [{ ...hit, code, note: cut(hit.ruleName, EXCEPTION_NOTE_MAX) }]
          : [];
      });
      const freshCarrier = carriers.find(
        (c) => !carrierLogs.has(`${c.ruleId}:${o.id}`),
      );
      if (
        freshCarrier &&
        // The highest-priority carrier decides: when the order already has it, a lower rule
        // must not suggest another one.
        carriers[0].code !== carrierCode(o.cargoProvider) &&
        freshCarrier.code !== carrierCode(o.cargoProvider) &&
        !o.suggestedCarrier &&
        o.facts.channel === 'trendyol' &&
        (o.status === 'created' || o.status === 'picking') &&
        (await this.suggestCarrier(tenantId, o.id, freshCarrier))
      ) {
        carriersSuggested += 1;
      }
    }

    let priceSuggestions = 0;
    let titleSuffixAdded = 0;
    let titleSuffixRemoved = 0;

    if (catalogPlans.length > 0) {
      const activeCompanyIds = await this.companies.activeIds();
      const activeCompanySet = new Set(activeCompanyIds);
      const warehouseCache = new Map<string, boolean>();
      const hasWarehouse = async (companyId: string): Promise<boolean> => {
        const cached = warehouseCache.get(companyId);
        if (cached !== undefined) return cached;
        const tracked =
          (await this.inventory.publishableTotals(companyId, [])) !== null;
        warehouseCache.set(companyId, tracked);
        return tracked;
      };

      try {
        for (const plan of catalogPlans) {
          const targetCompanies = plan.rule.companyId
            ? activeCompanySet.has(plan.rule.companyId)
              ? [plan.rule.companyId]
              : []
            : activeCompanyIds;

          if (plan.kind === 'price') {
            for (const companyId of targetCompanies) {
              if (!(await hasWarehouse(companyId))) continue;
              const res = await this.automations.suggestFromRule(user, {
                sourceRuleId: plan.rule.id,
                companyId,
                name: plan.rule.name,
                threshold: plan.threshold,
                percent: plan.percent,
              });
              priceSuggestions += res.created;
            }
          } else {
            for (const companyId of targetCompanies) {
              if (!(await hasWarehouse(companyId))) continue;
              const companyProducts =
                await this.products.productVariantsForRules(companyId);
              if (companyProducts.length === 0) continue;
              const allVariantIds = companyProducts.flatMap(
                (p) => p.variantIds,
              );
              const stock = await this.companyPublishableTotals(
                companyId,
                allVariantIds,
              );
              if (stock === null) continue;
              const evaluatedProductIds: string[] = [];
              const productIds: string[] = [];
              for (const p of companyProducts) {
                // A variant without a stock row is unknown, not 0: such a product may lose
                // the suffix once its known stock is high enough, but never gains it.
                const withStock = p.variantIds.filter((vid) => stock.has(vid));
                if (withStock.length === 0) continue;
                const totalAtp = withStock.reduce(
                  (sum, vid) => sum + (stock.get(vid) ?? 0),
                  0,
                );
                const low = totalAtp <= plan.threshold;
                if (low && withStock.length < p.variantIds.length) continue;
                evaluatedProductIds.push(p.id);
                if (low) productIds.push(p.id);
              }
              const res = await this.products.syncTitleSuffix({
                ruleId: plan.rule.id,
                companyId,
                suffix: plan.suffix,
                productIds,
                evaluatedProductIds,
                actorUserId: user.sub,
              });
              titleSuffixAdded += res.added;
              titleSuffixRemoved += res.removed;
            }
          }
        }
      } finally {
        // A rule switched off while this ran was cleaned up before these writes; also after an error.
        await this.cleanInactiveSources(user);
      }
    }

    return {
      data: {
        rules: rules.length,
        orders: orders.length,
        flagged,
        alreadyFlagged,
        skippedByLog,
        held,
        carriersSuggested,
        priceSuggestions,
        titleSuffixAdded,
        titleSuffixRemoved,
        unsupportedActions,
      },
    };
  }

  /** Switches off linked automations and removes title suffixes of rules that are no longer active. */
  private async cleanInactiveSources(user: AuthUser) {
    const [automations, products] = await Promise.all([
      this.automations.liveSourceRuleIds(),
      this.products.titleSuffixRuleIds(),
    ]);
    const ids = [...new Set([...automations, ...products])];
    if (ids.length === 0) return;
    const active = new Set(
      (
        await this.prisma.ruleEngineRule.findMany({
          where: { id: { in: ids }, deletedAt: null, isActive: true },
          select: { id: true },
        })
      ).map((r) => r.id),
    );
    for (const id of ids.filter((x) => !active.has(x))) {
      await this.automations.deactivateBySourceRule(id, user.sub);
      await this.products.clearTitleSuffixForRule(id, user.sub);
    }
  }

  /** Publishable (ATP) totals for a company's variants in chunks; null when the company keeps no stock. */
  private async companyPublishableTotals(
    companyId: string,
    variantIds: string[],
  ): Promise<Map<string, number> | null> {
    if (variantIds.length === 0) {
      return this.inventory.publishableTotals(companyId, []);
    }
    const merged = new Map<string, number>();
    for (let i = 0; i < variantIds.length; i += STOCK_PAGE) {
      const part = await this.inventory.publishableTotals(
        companyId,
        variantIds.slice(i, i + STOCK_PAGE),
      );
      if (part === null) return null;
      for (const [k, v] of part) merged.set(k, v);
    }
    return merged;
  }

  /** Flag, rule logs and audit record of one order, in one transaction. */
  private async flagOrder(
    tenantId: string,
    orderId: string,
    flags: { ruleId: string; ruleName: string; note: string }[],
  ): Promise<'flagged' | 'handled' | 'changed'> {
    const [first] = flags;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await this.orders.flagByRule(orderId, first.note, tx)))
          return 'changed';
        // The update above holds the row lock, so a parallel apply's logs are visible here.
        const handled = await tx.ruleEngineLog.findMany({
          where: {
            entityType: 'ORDER',
            isDryRun: false,
            entityId: orderId,
            ruleId: { in: flags.map((f) => f.ruleId) },
            actionTaken: { startsWith: 'FLAG_EXCEPTION' },
          },
          select: { id: true },
          take: 1,
        });
        if (handled.length > 0) throw new AlreadyHandled();
        for (const f of flags) {
          await tx.ruleEngineLog.create({
            data: {
              tenantId,
              ruleId: f.ruleId,
              entityType: 'ORDER',
              entityId: orderId,
              actionTaken: cut(`FLAG_EXCEPTION: ${f.note}`, ACTION_TAKEN_MAX),
              isDryRun: false,
            },
          });
        }
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'Order',
            entityId: orderId,
            before: { exceptionType: null, exceptionNote: null },
            after: {
              exceptionType: 'RULE_FLAG',
              exceptionNote: first.note,
              ruleId: first.ruleId,
              ruleName: first.ruleName,
            },
          },
          tx,
        );
        return 'flagged';
      });
    } catch (e) {
      if (e instanceof AlreadyHandled) return 'handled';
      throw e;
    }
  }

  /** Invoice hold, rule logs and audit record of one order, in one transaction. */
  private async holdOrder(
    tenantId: string,
    orderId: string,
    holds: { ruleId: string; ruleName: string; note: string }[],
  ): Promise<'held' | 'handled' | 'changed'> {
    const [first] = holds;
    const at = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await this.orders.holdInvoiceByRule(orderId, first.note, at, tx)))
          return 'changed';
        // The order status does not tell this: an issued invoice leaves it unchanged.
        if (await this.invoices.hasOutgoingSalesInvoice(orderId, tx))
          throw new AlreadyHandled();
        // The update above holds the row lock, so a parallel apply's logs are visible here.
        const handled = await tx.ruleEngineLog.findMany({
          where: {
            entityType: 'ORDER',
            isDryRun: false,
            entityId: orderId,
            ruleId: { in: holds.map((h) => h.ruleId) },
            actionTaken: { startsWith: 'HOLD_INVOICE' },
          },
          select: { id: true },
          take: 1,
        });
        if (handled.length > 0) throw new AlreadyHandled();
        for (const h of holds) {
          await tx.ruleEngineLog.create({
            data: {
              tenantId,
              ruleId: h.ruleId,
              entityType: 'ORDER',
              entityId: orderId,
              actionTaken: cut(`HOLD_INVOICE: ${h.note}`, ACTION_TAKEN_MAX),
              isDryRun: false,
            },
          });
        }
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'Order',
            entityId: orderId,
            before: { invoiceHoldAt: null, invoiceHoldNote: null },
            after: {
              invoiceHoldAt: at,
              invoiceHoldNote: first.note,
              ruleId: first.ruleId,
              ruleName: first.ruleName,
            },
          },
          tx,
        );
        return 'held';
      });
    } catch (e) {
      if (e instanceof AlreadyHandled) return 'handled';
      throw e;
    }
  }

  /** Carrier suggestion, rule log and audit record of one order, in one transaction. */
  private async suggestCarrier(
    tenantId: string,
    orderId: string,
    hit: {
      ruleId: string;
      ruleName: string;
      code: TrendyolCarrierCode;
      note: string;
    },
  ): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (
          !(await this.orders.suggestCarrierByRule(
            orderId,
            hit.code,
            hit.note,
            tx,
          ))
        )
          return false;
        // The update above holds the row lock, so a parallel apply's logs are visible here.
        const handled = await tx.ruleEngineLog.findMany({
          where: {
            entityType: 'ORDER',
            isDryRun: false,
            entityId: orderId,
            ruleId: hit.ruleId,
            actionTaken: { startsWith: 'SET_CARRIER' },
          },
          select: { id: true },
          take: 1,
        });
        if (handled.length > 0) throw new AlreadyHandled();
        await tx.ruleEngineLog.create({
          data: {
            tenantId,
            ruleId: hit.ruleId,
            entityType: 'ORDER',
            entityId: orderId,
            actionTaken: `SET_CARRIER: ${hit.code}`,
            isDryRun: false,
          },
        });
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'Order',
            entityId: orderId,
            before: { suggestedCarrier: null, suggestedCarrierNote: null },
            after: {
              suggestedCarrier: hit.code,
              suggestedCarrierNote: hit.note,
              ruleId: hit.ruleId,
              ruleName: hit.ruleName,
            },
          },
          tx,
        );
        return true;
      });
    } catch (e) {
      if (e instanceof AlreadyHandled) return false;
      throw e;
    }
  }
}
