import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN, isPlanCode, planFor, PLANS } from './plans.catalog.js';

describe('plan catalog (SUB-01)', () => {
  it('has unique codes and limits that never shrink from plan to plan', () => {
    expect(new Set(PLANS.map((p) => p.code)).size).toBe(PLANS.length);
    const keys = ['companies', 'channelAccounts', 'products', 'users'] as const;
    for (let i = 1; i < PLANS.length; i++) {
      for (const k of keys) {
        const prev = PLANS[i - 1].limits[k];
        const cur = PLANS[i].limits[k];
        expect(cur === null || (prev !== null && cur >= prev)).toBe(true);
      }
    }
  });

  it('falls back to the default plan for unknown codes', () => {
    expect(planFor('pro').code).toBe('pro');
    expect(planFor('legacy').code).toBe(DEFAULT_PLAN);
    expect(planFor(null).code).toBe(DEFAULT_PLAN);
    expect(isPlanCode('business')).toBe(true);
    expect(isPlanCode('gold')).toBe(false);
    expect(isPlanCode(1)).toBe(false);
  });
});
