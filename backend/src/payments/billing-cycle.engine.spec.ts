import { describe, expect, it } from 'vitest';
import {
  applyPaymentFailure,
  applyPaymentSuccess,
  BILLING_PERIOD_DAYS,
  createTrialState,
  DUNNING_RETRY_DAYS,
  priceKurusForPlan,
  scheduleCancelAtPeriodEnd,
} from './billing-cycle.engine.js';

describe('SUB-03 billing-cycle engine', () => {
  const t0 = new Date('2026-12-01T10:00:00.000Z');

  it('returns integer kuruş prices for paid plans and null for free/unknown', () => {
    expect(priceKurusForPlan('starter')).toBe(49_900);
    expect(priceKurusForPlan('pro')).toBe(99_900);
    expect(priceKurusForPlan('business')).toBe(249_900);
    expect(priceKurusForPlan('free')).toBeNull();
    expect(priceKurusForPlan('unknown')).toBeNull();
  });

  it('activates a 30-day period on payment success and extends remaining period on same-plan renewal', () => {
    const trial = createTrialState(t0, 14);
    expect(trial.status).toBe('trialing');

    const active = applyPaymentSuccess(trial, 'pro', t0);
    expect(active.status).toBe('active');
    expect(active.planCode).toBe('pro');
    expect(active.failedPaymentCount).toBe(0);
    expect(active.currentPeriodEnd.getTime() - t0.getTime()).toBe(BILLING_PERIOD_DAYS * 86_400_000);

    // Renewal 5 days before expiry extends from previous currentPeriodEnd (no lost days)
    const day25 = new Date(t0.getTime() + 25 * 86_400_000);
    const renewed = applyPaymentSuccess(active, 'pro', day25);
    expect(renewed.currentPeriodEnd.getTime() - active.currentPeriodEnd.getTime()).toBe(
      BILLING_PERIOD_DAYS * 86_400_000,
    );
  });

  it('runs dunning retries for failures 1..3 and cancels + downgrades to free on 4th failure', () => {
    let state = applyPaymentSuccess(null, 'pro', t0);

    for (let i = 0; i < DUNNING_RETRY_DAYS.length; i++) {
      const res = applyPaymentFailure(state, t0, `FAIL_${i + 1}`);
      expect(res.downgradeToFree).toBe(false);
      expect(res.next.status).toBe('past_due');
      expect(res.next.failedPaymentCount).toBe(i + 1);
      expect(res.next.nextRetryAt?.getTime()).toBe(t0.getTime() + DUNNING_RETRY_DAYS[i] * 86_400_000);
      state = res.next;
    }

    const finalFail = applyPaymentFailure(state, t0, 'FAIL_4');
    expect(finalFail.downgradeToFree).toBe(true);
    expect(finalFail.next.status).toBe('cancelled');
    expect(finalFail.next.planCode).toBe('free');
    expect(finalFail.next.nextRetryAt).toBeNull();
  });

  it('schedules cancellation at period end without immediately revoking access', () => {
    const active = applyPaymentSuccess(null, 'starter', t0);
    const cancelled = scheduleCancelAtPeriodEnd(active);
    expect(cancelled.status).toBe('active');
    expect(cancelled.cancelAtPeriodEnd).toBe(true);
  });
});
