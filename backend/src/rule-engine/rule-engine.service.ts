import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { EInvoiceService } from '../e-invoice/e-invoice.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  evaluate,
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

const MODULE = 'rule-engine';
const ENTITY = 'RuleEngineRule';
const EXCEPTION_NOTE_MAX = 500;
const ACTION_TAKEN_MAX = 200;
const SUPPORTED_ACTIONS = new Set<Action['type']>([
  'FLAG_EXCEPTION',
  'HOLD_INVOICE',
]);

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
        note: 'Siparişlerde desi ve ATP verisi yok; bu alanları kullanan kurallar siparişte eşleşmez.',
      },
    };
  }

  /**
   * Manually applies active rules' FLAG_EXCEPTION and HOLD_INVOICE actions to the latest 100 unshipped orders.
   * Never mutates order status, stock, prices, totals, issued invoices, carriers, or marketplaces;
   * HOLD_INVOICE only sets a local hold that blocks future sales-invoice issuance until released.
   * FLAG_EXCEPTION and HOLD_INVOICE run independently and deduplicate per action via rule_engine_logs:
   * a cleared flag or released hold is never re-applied by the same rule, while a new or previously
   * inactive/unmatched rule still can. Unsupported actions (SET_CARRIER, RAISE_PRICE_PERCENT,
   * ADD_TITLE_SUFFIX) are counted in `unsupportedActions` and not executed. The other counters count
   * orders, each at most once (`flagged`, `alreadyFlagged`, `skippedByLog` for flags; `held` for holds).
   */
  async apply(user: AuthUser) {
    await this.assertWriter(user);
    await this.ensureStarterRules();
    const tenantId = TenantContext.requireTenantId();
    const [rows, recent] = await Promise.all([
      this.prisma.ruleEngineRule.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ priority: 'asc' }, { name: 'asc' }],
        take: 200,
      }),
      this.orders.recentForRules(user, 100, WRITE, { unshippedOnly: true }),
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

    let flagged = 0;
    let alreadyFlagged = 0;
    let skippedByLog = 0;
    let held = 0;
    let unsupportedActions = 0;

    for (const o of orders) {
      const hits = evaluate(rules, o.facts as Facts, undefined, o.companyId);
      for (const hit of hits) {
        unsupportedActions += hit.actions.filter(
          (a) => !SUPPORTED_ACTIONS.has(a.type),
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
    }

    return {
      data: {
        rules: rules.length,
        orders: orders.length,
        flagged,
        alreadyFlagged,
        skippedByLog,
        held,
        unsupportedActions,
      },
    };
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
}
