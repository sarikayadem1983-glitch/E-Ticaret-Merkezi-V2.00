import { faturakesPlanFor, type TenantProducts } from './products.catalog.js';

/**
 * OPS-04: the portals sold and switched one by one. A marketplace is listed only
 * once its integration exists. Prices come with the purchase flow.
 */
export const MODULES = [
  'efatura',
  'panel',
  'trendyol',
  'hepsiburada',
  'n11',
  'amazon',
] as const;
export type ModuleCode = (typeof MODULES)[number];

/** Marketplace portals; each needs the panel (products, stock, orders). */
export const CHANNEL_MODULES: readonly ModuleCode[] = [
  'trendyol',
  'hepsiburada',
  'n11',
  'amazon',
];

export const MODULE_LABELS: Record<ModuleCode, string> = {
  efatura: 'e-Fatura',
  panel: 'Panel (ürün, stok, sipariş)',
  trendyol: 'Trendyol',
  hepsiburada: 'Hepsiburada',
  n11: 'n11',
  amazon: 'Amazon',
};

/**
 * Monthly price per portal in kuruş. PLACEHOLDERS for the test payment: real
 * prices come from the owner, and only the mock provider may sell at these.
 */
export const MODULE_PRICES_KURUS: Record<ModuleCode, number> = {
  efatura: 19_900,
  panel: 49_900,
  trendyol: 14_900,
  hepsiburada: 14_900,
  n11: 14_900,
  amazon: 14_900,
};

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
 * The open portals. A row decides its portal: only an `active` one within its
 * period opens it. Without a row the tenant keeps what it had before:
 * the panel from `pazarvisionEnabled`; e-invoicing from a FaturaKes plan or as
 * part of the panel; marketplace accounts from either product.
 * A marketplace needs the panel, except for an invoice-only store that never had
 * one (FaturaKes pulls its orders from the marketplace).
 */
export function effectiveModules(
  legacy: TenantProducts,
  rows: readonly ModuleRow[],
  now = new Date(),
): Set<ModuleCode> {
  const decided = new Map<ModuleCode, boolean>();
  for (const row of rows) {
    if (!isModuleCode(row.module)) continue;
    decided.set(
      row.module,
      row.status === 'active' &&
        (row.periodEnd === null || row.periodEnd > now),
    );
  }
  const invoicePlan = faturakesPlanFor(legacy.faturakesPlan) !== null;
  const open = new Set<ModuleCode>();
  if (decided.get('panel') ?? legacy.pazarvisionEnabled) open.add('panel');
  if (decided.get('efatura') ?? (invoicePlan || open.has('panel'))) {
    open.add('efatura');
  }
  const invoiceOnly =
    !legacy.pazarvisionEnabled && !open.has('panel') && open.has('efatura');
  for (const channel of CHANNEL_MODULES) {
    const wanted =
      decided.get(channel) ?? (legacy.pazarvisionEnabled || invoicePlan);
    if (wanted && (open.has('panel') || invoiceOnly)) open.add(channel);
  }
  return open;
}

/** The open portals in the shape the product guard and limits understand. */
export function effectiveProducts(
  legacy: TenantProducts,
  rows: readonly ModuleRow[],
  now = new Date(),
): TenantProducts {
  const open = effectiveModules(legacy, rows, now);
  const plan = faturakesPlanFor(legacy.faturakesPlan)?.code ?? null;
  return {
    pazarvisionEnabled: open.has('panel'),
    // A panel store without a plan stays unlimited; sold alone it is a trial.
    faturakesPlan: open.has('efatura')
      ? (plan ?? (open.has('panel') ? null : 'fk-trial'))
      : null,
  };
}
