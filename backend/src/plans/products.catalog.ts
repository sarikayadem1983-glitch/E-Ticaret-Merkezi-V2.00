/**
 * FKC-01: the products a tenant can subscribe to, independently of each other.
 * `pazarvision` is the full panel (plan in `tenants.plan`, catalog in
 * plans.catalog.ts). `faturakes` is FaturaKes Cloud (plan in
 * `tenants.faturakes_plan`; null means not subscribed).
 */
export const PRODUCTS = ['pazarvision', 'faturakes'] as const;
export type ProductCode = (typeof PRODUCTS)[number];

export function isProductCode(code: unknown): code is ProductCode {
  return (
    typeof code === 'string' && (PRODUCTS as readonly string[]).includes(code)
  );
}

export interface FaturakesLimits {
  /** Issued invoices per calendar month; enforced by the e-invoice service. */
  monthlyInvoices: number | null;
  companies: number | null;
  users: number | null;
}

export interface FaturakesPlan {
  code: string;
  name: string;
  limits: FaturakesLimits;
}

/** Prices are not decided yet (docs/FATURAKES_CLOUD.md §5); limits are placeholders. */
export const FATURAKES_PLANS = [
  {
    code: 'fk-trial',
    name: 'FaturaKes Deneme',
    limits: { monthlyInvoices: 50, companies: 1, users: 2 },
  },
  {
    code: 'fk-starter',
    name: 'FaturaKes Başlangıç',
    limits: { monthlyInvoices: 500, companies: 1, users: 3 },
  },
  {
    code: 'fk-pro',
    name: 'FaturaKes Profesyonel',
    limits: { monthlyInvoices: 5_000, companies: 3, users: 10 },
  },
] as const satisfies readonly FaturakesPlan[];

export type FaturakesPlanCode = (typeof FATURAKES_PLANS)[number]['code'];

export function isFaturakesPlanCode(code: unknown): code is FaturakesPlanCode {
  return (
    typeof code === 'string' && FATURAKES_PLANS.some((p) => p.code === code)
  );
}

/** The plan for a stored code, or null: an unknown code grants nothing (fail-closed). */
export function faturakesPlanFor(
  code: string | null | undefined,
): FaturakesPlan | null {
  return FATURAKES_PLANS.find((p) => p.code === code) ?? null;
}

export interface TenantProducts {
  pazarvisionEnabled: boolean;
  faturakesPlan: string | null;
}

/** Whether the stored entitlements grant the product. Unknown FaturaKes codes grant nothing. */
export function hasProduct(t: TenantProducts, product: ProductCode): boolean {
  return product === 'pazarvision'
    ? t.pazarvisionEnabled
    : faturakesPlanFor(t.faturakesPlan) !== null;
}
