import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { ProfitService } from './profit.service.js';

const user = { sub: 'u1' } as AuthUser;

function service(
  ids: string[],
  remaining: number,
  results: Record<string, 'ok' | 'excluded' | 'fail'>,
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
              netProfit: '1.00',
              profitMargin: '10.00',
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
      failed: 0,
      remaining: 0,
    });
  });
});
