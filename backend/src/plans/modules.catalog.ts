import { faturakesPlanFor, type TenantProducts } from './products.catalog.js';

/**
 * OPS-04: the portals sold and switched one by one. A marketplace is listed only
 * once its integration exists. Prices come with the purchase flow.
 */
export const MODULES = ['efatura', 'panel', 'trendyol'] as const;
export type ModuleCode = (typeof MODULES)[number];

/** Marketplace portals; each needs the panel (products, stock, orders). */
export const CHANNEL_MODULES: readonly ModuleCode[] = ['trendyol'];

export const MODULE_STATUSES = [
  'pending_payment',
  'active',
  'disabled',
  'ended',
] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export function isModuleCode(code: unknown): code is ModuleCode {
  return (
    typeof code === 'string' && (MODULES as readonly string[]).includes(code)
  );
}

export interface ModuleRow {
  module: string;
  status: string;
  periodEnd: Date | null;
}

/**
 * The open portals. Without a row a portal follows the tenant's products as
 * before (so nothing changes for existing tenants); a row overrides that, and
 * only an `active` row within its period opens.
 */
export function effectiveModules(
  legacy: TenantProducts,
  rows: readonly ModuleRow[],
  now = new Date(),
): Set<ModuleCode> {
  const open = new Set<ModuleCode>();
  if (legacy.pazarvisionEnabled) {
    open.add('panel');
    for (const c of CHANNEL_MODULES) open.add(c);
  }
  if (faturakesPlanFor(legacy.faturakesPlan)) open.add('efatura');
  for (const row of rows) {
    if (!isModuleCode(row.module)) continue;
    const active =
      row.status === 'active' &&
      (row.periodEnd === null || row.periodEnd > now);
    if (active) open.add(row.module);
    else open.delete(row.module);
  }
  if (!open.has('panel')) for (const c of CHANNEL_MODULES) open.delete(c);
  return open;
}

/** The open portals in the shape the product guard and limits understand. */
export function effectiveProducts(
  legacy: TenantProducts,
  rows: readonly ModuleRow[],
  now = new Date(),
): TenantProducts {
  const open = effectiveModules(legacy, rows, now);
  return {
    pazarvisionEnabled: open.has('panel'),
    faturakesPlan: open.has('efatura')
      ? (faturakesPlanFor(legacy.faturakesPlan)?.code ?? 'fk-trial')
      : null,
  };
}
