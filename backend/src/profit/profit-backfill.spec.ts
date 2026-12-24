import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { ProfitService } from './profit.service.js';

const user = { sub: 'u1' } as AuthUser;

function service(
  ids: string[],
  remaining: number,
  results: Record<string, 'ok' | 'excluded' | 'fail' | 'missing'>,
) {
  const svc = Object.create(ProfitService.prototype) as ProfitService;
  (svc as unknown as { orders: unknown }).orders = {
    idsMissingEconomics: vi.fn().mockResolvedValue({ ids, remaining }),
  };
  svc.recalculateEconomics = vi.fn(async (_u: AuthUser, id: string) => {
    if (results[id] === 'fail') throw new Error('forbidden');
    return {
      data:
        results[id] === 'excluded'
          ? { excluded: true as const }
          : {
              excluded: false as const,
              netProfit: results[id] === 'missing' ? null : '1.00',
              profitMargin: results[id] === 'missing' ? null : '10.00',
              missingCostItems: results[id] === 'missing' ? 1 : 0,
              exceptionType: null,
            },
    };
  }) as unknown as ProfitService['recalculateEconomics'];
  return svc;
}

describe('ProfitService.backfillEconomics', () => {
  it('counts updated, skipped and failed orders and keeps going after a failure', async () => {
    const svc = service(['a', 'b', 'c', 'd'], 130, {
      a: 'ok',
      b: 'fail',
      c: 'excluded',
      d: 'ok',
    });
    const { data } = await svc.backfillEconomics(user, 50);
    expect(data).toEqual({
      processed: 4,
      updated: 2,
      skipped: 1,
      missingCost: 0,
      failed: 1,
      remaining: 128,
    });
    expect(svc.recalculateEconomics).toHaveBeenCalledTimes(4);
  });

  it('does nothing when no order is missing', async () => {
    const svc = service([], 0, {});
    const { data } = await svc.backfillEconomics(user);
    expect(data).toEqual({
      processed: 0,
      updated: 0,
      skipped: 0,
      missingCost: 0,
      failed: 0,
      remaining: 0,
    });
  });

  it('counts orders without a purchase cost apart and leaves them in remaining', async () => {
    const svc = service(['a', 'b', 'c'], 3, {
      a: 'ok',
      b: 'missing',
      c: 'missing',
    });
    const { data } = await svc.backfillEconomics(user);
    expect(data).toEqual({
      processed: 3,
      updated: 1,
      skipped: 0,
      missingCost: 2,
      failed: 0,
      remaining: 2,
    });
  });
});

describe('ProfitService.recalculateEconomics', () => {
  function recalc(profit: {
    netProfit: string;
    marginPct: string;
    missingCostItems: number;
  }) {
    const svc = Object.create(ProfitService.prototype) as ProfitService;
    const setEconomics = vi.fn().mockResolvedValue({ exceptionType: null });
    (svc as unknown as { orders: unknown }).orders = { setEconomics };
    svc.calculateOrderProfitById = vi.fn().mockResolvedValue({
      data: { excluded: false, ...profit },
    });
    return { svc, setEconomics };
  }

  it('stores no profit when a purchase cost is missing: the number would be too high', async () => {
    const { svc, setEconomics } = recalc({
      netProfit: '731.15',
      marginPct: '73.19',
      missingCostItems: 1,
    });
    const { data } = await svc.recalculateEconomics(user, 'o1');
    expect(setEconomics).toHaveBeenCalledWith('o1', {
      netProfit: null,
      profitMargin: null,
    });
    expect(data).toMatchObject({
      excluded: false,
      netProfit: null,
      profitMargin: null,
      missingCostItems: 1,
    });
  });

  it('keeps a loss even when a purchase cost is missing: the real loss is only bigger', async () => {
    const { svc, setEconomics } = recalc({
      netProfit: '-12.00',
      marginPct: '-8.00',
      missingCostItems: 1,
    });
    await svc.recalculateEconomics(user, 'o1');
    expect(setEconomics).toHaveBeenCalledWith('o1', {
      netProfit: '-12.00',
      profitMargin: '-8.00',
    });
  });

  it('stores the numbers when every cost is known', async () => {
    const { svc, setEconomics } = recalc({
      netProfit: '40.00',
      marginPct: '20.00',
      missingCostItems: 0,
    });
    const { data } = await svc.recalculateEconomics(user, 'o1');
    expect(setEconomics).toHaveBeenCalledWith('o1', {
      netProfit: '40.00',
      profitMargin: '20.00',
    });
    expect(data).toMatchObject({ netProfit: '40.00', missingCostItems: 0 });
  });
});
