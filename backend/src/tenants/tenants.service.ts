import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '../database/prisma.types.js';
import {
  effectiveModules,
  effectiveProducts,
  type ModuleCode,
  type ModuleStatus,
} from '../plans/modules.catalog.js';
import type { TenantProducts } from '../plans/products.catalog.js';
import { type ProductState, TenantsRepository } from './tenants.repository.js';

/** Public API of the tenants module. Other modules never touch the tenants table directly. */
@Injectable()
export class TenantsService {
  constructor(private readonly repository: TenantsRepository) {}

  /** Must run inside TenantContext.runAsSystem: no tenant exists yet. */
  create(tx: PrismaTx, input: { name: string; slug: string }) {
    return this.repository.create(tx, input);
  }

  /** Must run inside TenantContext.runAsSystem: slugs are global. */
  async takenSlugs(tx: PrismaTx, candidates: string[]): Promise<Set<string>> {
    const rows = await this.repository.findSlugs(tx, candidates);
    return new Set(rows.map((r) => r.slug));
  }

  /** Runs in the tenant's own context; the extension pins the lookup to that id. */
  async isActive(tx: PrismaTx, id: string): Promise<boolean> {
    return (await this.repository.findActive(tx, id)) !== null;
  }

  /** SUB-01: the tenant's plan code as stored (may be unknown to the catalog). */
  async plan(tx: PrismaTx, id: string): Promise<string | null> {
    return (await this.repository.findPlan(tx, id))?.plan ?? null;
  }

  /**
   * SUB-01: only PlansService calls this, with a catalog-checked code and an
   * audit row (pinned by plans.guard.spec.ts). False when the plan changed meanwhile.
   */
  async setPlan(
    tx: PrismaTx,
    id: string,
    from: string,
    plan: string,
  ): Promise<boolean> {
    return (await this.repository.setPlan(tx, id, from, plan)).count === 1;
  }

  /** FKC-01: stored product entitlements, or null when the tenant does not exist. */
  async products(tx: PrismaTx, id: string): Promise<TenantProducts | null> {
    const t = await this.repository.findAccess(tx, id);
    return t && effectiveProducts(t, t.modules);
  }

  /** The products as stored on the tenant, ignoring portal rows (to change them). */
  storedProducts(tx: PrismaTx, id: string): Promise<TenantProducts | null> {
    return this.repository.findProducts(tx, id);
  }

  /** OPS-04: whether the portal is open for the tenant right now (false when gone). */
  async hasModule(
    tx: PrismaTx,
    id: string,
    module: ModuleCode,
  ): Promise<boolean> {
    const t = await this.repository.findAccess(tx, id);
    return t !== null && effectiveModules(t, t.modules).has(module);
  }

  /** OPS-04: status of the portal row, null when the tenant has none. */
  async moduleStatus(
    tx: PrismaTx,
    id: string,
    module: ModuleCode,
  ): Promise<string | null> {
    return (await this.repository.findModule(tx, id, module))?.status ?? null;
  }

  /** OPS-04: the stored row of one portal; null when the default applies. */
  moduleRow(tx: PrismaTx, id: string, module: ModuleCode) {
    return this.repository.findModule(tx, id, module);
  }

  /** OPS-04: only PlansService calls this (audited). Returns the previous status. */
  async setModule(
    tx: PrismaTx,
    id: string,
    module: ModuleCode,
    data: { status: ModuleStatus; reason: string; periodEnd: Date | null },
  ): Promise<string | null> {
    const before = await this.repository.findModule(tx, id, module);
    await this.repository.saveModule(tx, id, module, data);
    return before?.status ?? null;
  }

  /** FKC-01: only PlansService calls this (audited). False when it changed meanwhile. */
  async setFaturakesPlan(
    tx: PrismaTx,
    id: string,
    from: ProductState,
    plan: string | null,
  ): Promise<boolean> {
    return (
      (await this.repository.setFaturakesPlan(tx, id, from, plan)).count === 1
    );
  }

  /** FKC-01: only PlansService calls this (audited). False when it changed meanwhile. */
  async setPazarvisionEnabled(
    tx: PrismaTx,
    id: string,
    from: ProductState,
    enabled: boolean,
  ): Promise<boolean> {
    return (
      (await this.repository.setPazarvisionEnabled(tx, id, from, enabled))
        .count === 1
    );
  }

  /** FKC-05: plan and products for a limit check (null when the tenant is gone). */
  async limitInputs(tx: PrismaTx, id: string) {
    const t = await this.repository.findLimitInputs(tx, id);
    return t && { plan: t.plan, ...effectiveProducts(t, t.modules) };
  }

  /** FKC-05: serialises limit checks of this tenant until the transaction ends. */
  async lockForLimits(tx: PrismaTx, id: string): Promise<void> {
    await this.repository.lockForLimits(tx, id);
  }

  /** R-30: every store id, for the operator key rotation (system context). */
  allIds(tx: PrismaTx) {
    return this.repository.findAllIds(tx);
  }

  /** OPS-04: only the platform module calls this, in system context. */
  listPage(tx: PrismaTx, search: string, page: number, perPage: number) {
    return this.repository.findPage(tx, search, page, perPage);
  }

  /** OPS-04: only PlatformStoresService calls this (audited). */
  setActive(tx: PrismaTx, id: string, active: boolean): Promise<boolean> {
    return this.repository.setActive(tx, id, active);
  }

  /** OPS-04: the portals open right now. */
  async openModules(tx: PrismaTx, id: string): Promise<ModuleCode[]> {
    const t = await this.repository.findAccess(tx, id);
    return t ? [...effectiveModules(t, t.modules)] : [];
  }

  /** Name and slug for display, e.g. the signed-in user's profile. */
  profile(tx: PrismaTx, id: string) {
    return this.repository.findProfile(tx, id);
  }
}
