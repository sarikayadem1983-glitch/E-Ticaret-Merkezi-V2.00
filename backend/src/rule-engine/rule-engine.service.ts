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
import type { Prisma } from '../generated/prisma/client.js';
import { OrdersService } from '../orders/orders.service.js';
import {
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
      conditions: r.conditionsJson as unknown as Condition[],
      actions: r.actionsJson as unknown as Action[],
    }));
    const lines = simulate(
      rules,
      orders.map((o) => ({
        id: o.id,
        label: o.label,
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
}
