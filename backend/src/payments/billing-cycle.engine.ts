import type { PlanCode } from '../plans/plans.catalog.js';

/**
 * SUB-03: Pure subscription billing-cycle & dunning state machine.
 * All prices are integer kuruş (1 TRY = 100), never floats.
 */

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled';

export const BILLING_PERIOD_DAYS = 30;
export const DEFAULT_TRIAL_DAYS = 14;
/** Dunning retry intervals (days) after 1st, 2nd, and 3rd failed payment. 4th failure cancels & downgrades to free. */
export const DUNNING_RETRY_DAYS = [1, 3, 7] as const;
export const MAX_FAILED_PAYMENTS = DUNNING_RETRY_DAYS.length;

/** Paid subscription plan monthly prices in integer kuruş (TRY). */
export const PAID_PLAN_PRICES_KURUS: Readonly<Record<Exclude<PlanCode, 'free'>, number>> = {
  starter: 49_900,
  pro: 99_900,
  business: 249_900,
};

export function priceKurusForPlan(planCode: string): number | null {
  if (planCode === 'starter' || planCode === 'pro' || planCode === 'business') {
    return PAID_PLAN_PRICES_KURUS[planCode];
  }
  return null;
}

export interface SubscriptionState {
  planCode: PlanCode;
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  failedPaymentCount: number;
  lastPaymentError: string | null;
  nextRetryAt: Date | null;
}

const DAY_MS = 86_400_000;
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);

export function createTrialState(now: Date, trialDays = DEFAULT_TRIAL_DAYS): SubscriptionState {
  const end = addDays(now, Math.max(1, trialDays));
  return {
    planCode: 'free',
    status: 'trialing',
    trialEndsAt: end,
    currentPeriodStart: now,
    currentPeriodEnd: end,
    cancelAtPeriodEnd: false,
    failedPaymentCount: 0,
    lastPaymentError: null,
    nextRetryAt: null,
  };
}

/**
 * Transitions subscription to `active` upon verified payment success.
 * If already active on the same plan with remaining time, extends from `currentPeriodEnd`;
 * otherwise starts a fresh 30-day period from `now`.
 */
export function applyPaymentSuccess(
  current: SubscriptionState | null,
  planCode: Exclude<PlanCode, 'free'>,
  now: Date,
): SubscriptionState {
  const extendFrom =
    current &&
    current.status === 'active' &&
    current.planCode === planCode &&
    current.currentPeriodEnd.getTime() > now.getTime()
      ? current.currentPeriodEnd
      : now;

  return {
    planCode,
    status: 'active',
    trialEndsAt: current?.trialEndsAt ?? null,
    currentPeriodStart: now,
    currentPeriodEnd: addDays(extendFrom, BILLING_PERIOD_DAYS),
    cancelAtPeriodEnd: false,
    failedPaymentCount: 0,
    lastPaymentError: null,
    nextRetryAt: null,
  };
}

/**
 * Applies a failed payment attempt (dunning).
 * Failures 1..3 -> `past_due` with scheduled `nextRetryAt`.
 * Failure 4+ -> `cancelled` and signals downgrade to `free` plan.
 */
export function applyPaymentFailure(
  current: SubscriptionState,
  now: Date,
  errorReason = 'PAYMENT_FAILED',
): { next: SubscriptionState; downgradeToFree: boolean } {
  const nextCount = current.failedPaymentCount + 1;
  const safeReason = errorReason.trim().slice(0, 200) || 'PAYMENT_FAILED';

  if (nextCount <= MAX_FAILED_PAYMENTS) {
    const retryDays = DUNNING_RETRY_DAYS[nextCount - 1];
    return {
      downgradeToFree: false,
      next: {
        ...current,
        status: 'past_due',
        failedPaymentCount: nextCount,
        lastPaymentError: safeReason,
        nextRetryAt: addDays(now, retryDays),
      },
    };
  }

  return {
    downgradeToFree: true,
    next: {
      ...current,
      planCode: 'free',
      status: 'cancelled',
      cancelAtPeriodEnd: false,
      failedPaymentCount: nextCount,
      lastPaymentError: safeReason,
      nextRetryAt: null,
    },
  };
}

/** Marks subscription to cancel at the end of the current paid period. */
export function scheduleCancelAtPeriodEnd(current: SubscriptionState): SubscriptionState {
  return {
    ...current,
    cancelAtPeriodEnd: true,
  };
}
