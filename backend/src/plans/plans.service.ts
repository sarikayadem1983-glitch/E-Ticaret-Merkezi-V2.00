import type { PrismaTx } from '../database/prisma.types.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { ChannelsService } from '../channels/channels.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { MembershipsRepository } from '../memberships/memberships.repository.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';
import {
  isPlanCode,
  type PlanCode,
  type PlanLimits,
  planFor,
  PLANS,
} from './plans.catalog.js';

import {
  FATURAKES_PLANS,
  faturakesPlanFor,
  isFaturakesPlanCode,
  isProductCode,
  PRODUCTS,
} from './products.catalog.js';
import {
  CHANNEL_MODULES,
  isModuleCode,
  MODULE_STATUSES,
  type ModuleStatus,
  MODULES,
} from './modules.catalog.js';

export type PlanUsage = PlanLimits;

/** A tenant with no product could not even sign out (every route needs one). */
const noProductLeft = () =>
  new BadRequestException(
    'Hesapta en az bir ürün açık kalmalı; hesabı kapatmak için ayrı işlem kullanın',
  );

/**
 * SUB-01: the tenant's plan, its limits and current usage. Counts come from
 * the owning modules' services; this module reads no other table itself.
 * Runs in the caller's tenant context.
 */
@Injectable()
export class PlansService {
  private readonly log = new Logger(PlansService.name);

  constructor(
    private readonly tenants: TenantsService,
    private readonly companies: CompaniesService,
    private readonly channels: ChannelsService,
    private readonly products: ProductsService,
    private readonly memberships: MembershipsRepository,
    private readonly audit: AuditService,
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
  ) {}

  async current() {
    const tenantId = TenantContext.requireTenantId();
    const stored = await this.tenants.plan(this.prisma, tenantId);
    if (stored === null) throw new NotFoundException('Hesap bulunamadı');
    if (!isPlanCode(stored)) {
      this.log.debug(
        `Unknown plan code on tenant ${tenantId}; default limits apply`,
      );
    }
    const plan = planFor(stored);
    const [companies, channelAccounts, products, users] = await Promise.all([
      this.companies.countActive(),
      this.channels.countActiveAccounts(),
      this.products.countActive(),
      this.memberships.countActive(),
    ]);
    const usage: PlanUsage = { companies, channelAccounts, products, users };
    const entitled = await this.tenants.products(this.prisma, tenantId);
    const fk = faturakesPlanFor(entitled?.faturakesPlan);
    return {
      plan: plan.code,
      name: plan.name,
      limits: plan.limits,
      usage,
      products: {
        pazarvision: entitled?.pazarvisionEnabled ?? false,
        faturakes: fk
          ? { plan: fk.code, name: fk.name, limits: fk.limits }
          : null,
      },
    };
  }

  /** OPS-04: a store is closed by suspending it, not by closing every portal. */
  private async assertSomethingOpen(tx: PrismaTx, id: string): Promise<void> {
    const open = await this.tenants.products(tx, id);
    if (
      open &&
      !open.pazarvisionEnabled &&
      faturakesPlanFor(open.faturakesPlan) === null
    ) {
      throw noProductLeft();
    }
  }

  /**
   * OPS-04: opens or closes one portal of the current tenant, with an audit row.
   * Takes effect on the next request; nothing is deleted.
   */
  setModule(
    module: string,
    status: string,
    reason: string,
    periodEnd: Date | null = null,
  ): Promise<void> {
    return this.setModules([module], status, reason, null, periodEnd);
  }

  /** Several portals at once: all of them change, or none does. */
  async setModules(
    modules: readonly string[],
    status: string,
    reason: string,
    platformAdminId: string | null = null,
    periodEnd: Date | null = null,
    /** Runs last inside the same transaction (the caller's own record of it). */
    onApplied?: (tx: PrismaTx) => Promise<void>,
  ): Promise<void> {
    if (modules.length === 0 || !modules.every(isModuleCode)) {
      throw new BadRequestException(
        `Bilinmeyen portal: geçerli kodlar ${MODULES.join(', ')}`,
      );
    }
    const codes = modules.filter(isModuleCode);
    if (!(MODULE_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException('Bilinmeyen portal durumu');
    }
    const why = reason.trim();
    if (why.length === 0 || why.length > 200) {
      throw new BadRequestException('Neden 1–200 karakter olmalı');
    }
    const tenantId = TenantContext.requireTenantId();
    await this.prisma.$transaction(async (tx) => {
      // Two closings at once must not both pass the "one portal stays" check.
      await this.tenants.lockForLimits(tx, tenantId);
      for (const module of codes) {
        // A paid period survives a switch: closing keeps it, and reopening
        // inside it must not turn it into an open-ended portal.
        const stored =
          (await this.tenants.moduleRow(tx, tenantId, module))?.periodEnd ??
          null;
        const kept =
          status !== 'active' || (stored !== null && stored > new Date())
            ? stored
            : null;
        const from = await this.tenants.setModule(tx, tenantId, module, {
          status: status as ModuleStatus,
          reason: why,
          periodEnd: periodEnd ?? kept,
        });
        await this.audit.record(
          {
            action: 'UPDATE',
            module: 'plans',
            entityType: 'TenantModule',
            entityId: tenantId,
            actorUserId: null,
            before: { [module]: from ?? 'default' },
            // `portal` is only here so the diff keeps the name even when
            // the status did not change.
            after: {
              portal: module,
              [module]: status,
              reason: why,
              ...(platformAdminId ? { platformAdminId } : {}),
            },
            ...(platformAdminId ? { origin: false } : {}),
          },
          tx,
        );
      }
      await this.assertSomethingOpen(tx, tenantId);
      await onApplied?.(tx);
    });
  }

  /**
   * OPS-04: what a customer may buy now. A portal the operator closed cannot be
   * bought back, and one that is open without an end date needs no payment.
   */
  async portalStates(tx: PrismaTx) {
    const tenantId = TenantContext.requireTenantId();
    const states = [];
    for (const module of MODULES) {
      const row = await this.tenants.moduleRow(tx, tenantId, module);
      const open = await this.tenants.hasModule(tx, tenantId, module);
      const periodEnd = row?.periodEnd ?? null;
      const blocked: 'closed_by_admin' | 'open' | null =
        row?.status === 'disabled'
          ? 'closed_by_admin'
          : open && periodEnd === null
            ? 'open'
            : null;
      states.push({ module, open, periodEnd, blocked });
    }
    return states;
  }

  /**
   * OPS-04: opens the portals of a verified payment, inside the payment's own
   * transaction. Time still left is kept. A portal that became unbuyable while
   * the customer was paying is left as it is and named in the audit row.
   */
  async openPurchased(
    tx: PrismaTx,
    modules: readonly string[],
    days: number,
    reference: string,
    now: Date,
  ): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    await this.tenants.lockForLimits(tx, tenantId);
    const states = await this.portalStates(tx);
    const stored = await this.tenants.storedProducts(tx, tenantId);
    // MODULES lists the panel before the marketplaces that need it.
    for (const state of states.filter((s) => modules.includes(s.module))) {
      let skipped: string | null = state.blocked;
      if (!skipped && CHANNEL_MODULES.includes(state.module)) {
        // An invoice-only store uses marketplaces without a panel.
        const usable =
          (await this.tenants.hasModule(tx, tenantId, 'panel')) ||
          (!stored?.pazarvisionEnabled &&
            (await this.tenants.hasModule(tx, tenantId, 'efatura')));
        if (!usable) skipped = 'panel_closed';
      }
      if (skipped) {
        this.log.warn(
          `Paid portal not opened (${skipped}): tenant ${tenantId}, ${state.module}, ${reference}`,
        );
      }
      const from =
        state.periodEnd && state.periodEnd > now ? state.periodEnd : now;
      const periodEnd = new Date(from.getTime() + days * 86_400_000);
      if (!skipped) {
        await this.tenants.setModule(tx, tenantId, state.module, {
          status: 'active',
          reason: reference.slice(0, 200),
          periodEnd,
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'plans',
          entityType: 'TenantModule',
          entityId: tenantId,
          actorUserId: null,
          after: {
            portal: state.module,
            reference,
            ...(skipped
              ? { skipped }
              : { status: 'active', periodEnd: periodEnd.toISOString() }),
          },
        },
        tx,
      );
    }
  }

  /**
   * FKC-01 operator-only product change (no API until SUB-02/03). `faturakes`
   * takes a FaturaKes plan code or `none`; `pazarvision` takes `on` or `off`.
   * Same transaction and audit rules as changePlan.
   */
  async changeProduct(
    product: string,
    value: string,
    reason: string,
  ): Promise<{ from: string; to: string }> {
    if (!isProductCode(product)) {
      throw new BadRequestException(
        `Bilinmeyen ürün: geçerli kodlar ${PRODUCTS.join(', ')}`,
      );
    }
    const why = reason.trim();
    if (why.length === 0 || why.length > 200) {
      throw new BadRequestException('Neden 1–200 karakter olmalı');
    }
    const tenantId = TenantContext.requireTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.tenants.lockForLimits(tx, tenantId);
      const current = await this.tenants.storedProducts(tx, tenantId);
      if (current === null) throw new NotFoundException('Hesap bulunamadı');
      // A portal row decides over the stored product: never report a switch
      // that would have no effect. Changing the invoice plan of an open portal
      // is still allowed.
      const module = product === 'faturakes' ? 'efatura' : 'panel';
      const override = await this.tenants.moduleStatus(tx, tenantId, module);
      if (
        override !== null &&
        !(product === 'faturakes' && override === 'active' && value !== 'none')
      ) {
        throw new ConflictException(
          `${module} portalı ayrıca ayarlanmış; değişikliği portal üzerinden yapın`,
        );
      }
      let from: string;
      let to: string;
      let changed: boolean;
      if (product === 'faturakes') {
        if (value !== 'none' && !isFaturakesPlanCode(value)) {
          throw new BadRequestException(
            `Bilinmeyen FaturaKes planı: geçerli kodlar none, ${FATURAKES_PLANS.map((p) => p.code).join(', ')}`,
          );
        }
        const next = value === 'none' ? null : value;
        if (next === null && !current.pazarvisionEnabled) throw noProductLeft();
        from = current.faturakesPlan ?? 'none';
        to = next ?? 'none';
        changed =
          current.faturakesPlan === next ||
          (await this.tenants.setFaturakesPlan(tx, tenantId, current, next));
      } else {
        if (value !== 'on' && value !== 'off') {
          throw new BadRequestException(
            'PazarVision için değer on veya off olmalı',
          );
        }
        const next = value === 'on';
        if (!next && faturakesPlanFor(current.faturakesPlan) === null)
          throw noProductLeft();
        from = current.pazarvisionEnabled ? 'on' : 'off';
        to = value;
        changed =
          current.pazarvisionEnabled === next ||
          (await this.tenants.setPazarvisionEnabled(
            tx,
            tenantId,
            current,
            next,
          ));
      }
      if (!changed)
        throw new ConflictException('Ürün aynı anda değişti; yeniden deneyin');
      await this.assertSomethingOpen(tx, tenantId);
      if (from !== to) {
        await this.audit.record(
          {
            action: 'UPDATE',
            module: 'plans',
            entityType: 'Tenant',
            entityId: tenantId,
            actorUserId: null,
            // Keyed by product: the audit diff drops keys equal on both sides.
            before: { [product]: from },
            after: { [product]: to, reason: why, source: 'operator-cli' },
          },
          tx,
        );
      }
      return { from, to };
    });
  }

  /**
   * Operator-only or billing-driven plan change. Runs in the target tenant's context;
   * the change and its audit row commit together.
   */
  async changePlan(
    code: string,
    reason: string,
    source: 'operator-cli' | 'billing-webhook' = 'operator-cli',
  ): Promise<{ from: string; to: PlanCode }> {
    return this.prisma.$transaction((tx) =>
      this.changePlanInTx(tx, code, reason, source),
    );
  }

  /**
   * SUB-03: transaction-aware plan change so webhook deduplication, subscription update,
   * and `tenants.plan` sync commit or roll back atomically (no split-brain).
   */
  async changePlanInTx(
    tx: Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0],
    code: string,
    reason: string,
    source: 'operator-cli' | 'billing-webhook' = 'operator-cli',
  ): Promise<{ from: string; to: PlanCode }> {
    if (!isPlanCode(code)) {
      throw new BadRequestException(
        `Bilinmeyen plan: geçerli kodlar ${PLANS.map((p) => p.code).join(', ')}`,
      );
    }
    const why = reason.trim();
    if (why.length === 0 || why.length > 200) {
      throw new BadRequestException('Neden 1–200 karakter olmalı');
    }
    const tenantId = TenantContext.requireTenantId();
    const from = await this.tenants.plan(tx, tenantId);
    if (from === null) throw new NotFoundException('Hesap bulunamadı');
    if (from !== code) {
      if (!(await this.tenants.setPlan(tx, tenantId, from, code))) {
        throw new ConflictException('Plan aynı anda değişti; yeniden deneyin');
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'plans',
          entityType: 'Tenant',
          entityId: tenantId,
          actorUserId: null,
          before: { plan: from },
          after: { plan: code, reason: why, source },
        },
        tx,
      );
    }
    return { from, to: code };
  }
}
