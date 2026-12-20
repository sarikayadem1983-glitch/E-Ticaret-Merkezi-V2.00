/**
 * SUB-01: subscription plans. Kept in code (not a table) until pricing and
 * payment (SUB-02) are decided; `tenants.plan` stores the code. A limit of
 * null means unlimited. Limits are shown here and enforced in SUB-04.
 */
export interface PlanLimits {
  companies: number | null;
  channelAccounts: number | null;
  products: number | null;
  users: number | null;
}

export interface Plan {
  code: string;
  name: string;
  limits: PlanLimits;
}

export const PLANS = [
  {
    code: 'free',
    name: 'Deneme',
    limits: { companies: 1, channelAccounts: 1, products: 100, users: 2 },
  },
  {
    code: 'starter',
    name: 'Başlangıç',
    limits: { companies: 1, channelAccounts: 2, products: 1_000, users: 3 },
  },
  {
    code: 'pro',
    name: 'Profesyonel',
    limits: { companies: 3, channelAccounts: 5, products: 10_000, users: 10 },
  },
  {
    code: 'business',
    name: 'Kurumsal',
    limits: {
      companies: null,
      channelAccounts: null,
      products: null,
      users: null,
    },
  },
] as const satisfies readonly Plan[];

export type PlanCode = (typeof PLANS)[number]['code'];
export const DEFAULT_PLAN: PlanCode = 'free';

export function isPlanCode(code: unknown): code is PlanCode {
  return typeof code === 'string' && PLANS.some((p) => p.code === code);
}

/** The plan for a stored code; an unknown or missing code falls back to the default (fail-closed). */
export function planFor(code: string | null | undefined): Plan {
  return (
    PLANS.find((p) => p.code === code) ??
    PLANS.find((p) => p.code === DEFAULT_PLAN)!
  );
}
