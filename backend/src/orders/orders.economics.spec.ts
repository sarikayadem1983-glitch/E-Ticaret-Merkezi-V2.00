import { describe, expect, it, vi } from 'vitest';
import { OrdersService } from './orders.service.js';

const NOW = new Date('2026-12-20T12:00:00Z');
const min = (m: number) => new Date(NOW.getTime() + m * 60_000);
const user = { sub: 'u1' } as never;

function build(prisma: Record<string, unknown>, scope: string[] | null = null) {
  const access = {
    companyScope: vi.fn().mockResolvedValue(scope),
    assertCompanyPermission: vi.fn().mockResolvedValue(undefined),
  };
  return new OrdersService(
    prisma as never,
    access as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('OrdersService PH2-03', () => {
  it('slaRadar counts only unshipped orders with a deadline and scopes the query', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { slaDeadline: min(30), status: 'created' },
      { slaDeadline: min(200), status: 'picking' },
      { slaDeadline: min(-5), status: 'created' },
    ]);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const count = vi.fn().mockResolvedValue(2);
    const svc = build({ order: { findMany, count } }, ['c1']);
    const r = await svc.slaRadar(user);
    vi.useRealTimers();
    expect(r.data).toEqual({
      under1h: 2,
      under4h: 3,
      under8h: 3,
      overdue: 1,
      noDeadline: 2,
    });
    // Orders whose deadline is unknown are counted apart, with the same scope and statuses.
    const unknown = count.mock.calls[0][0].where;
    expect(unknown.companyId).toEqual({ in: ['c1'] });
    expect(unknown.status.in).not.toContain('shipped');
    expect(unknown.slaDeadline).toBeNull();
    const where = findMany.mock.calls[0][0].where;
    expect(where.companyId).toEqual({ in: ['c1'] });
    expect(where.status.in).not.toContain('shipped');
    expect(where.slaDeadline).toEqual({ not: null });
  });

  it('listExceptions orders by urgency, pages in memory and formats money', async () => {
    const row = (id: string, type: string, sla: Date | null, net: string) => ({
      id,
      companyId: 'c1',
      channel: 'trendyol',
      externalOrderNo: id,
      status: 'created',
      currency: 'TRY',
      total: { toFixed: () => '100.00' },
      orderedAt: NOW,
      slaDeadline: sla,
      netProfit: { toFixed: () => net },
      profitMargin: { toFixed: () => '-5.00' },
      exceptionType: type,
      exceptionNote: null,
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([
        row('loss', 'LOSS_ORDER', null, '-9.00'),
        row('sla', 'SLA_CRITICAL', min(10), '5.00'),
      ]);
    const svc = build({ order: { findMany } });
    const r = await svc.listExceptions(user, { page: 1, per_page: 1 });
    expect(r.data.map((x) => x.id)).toEqual(['sla']);
    expect(r.meta).toEqual({ page: 1, per_page: 1, total: 2 });
    expect(r.data[0].total).toBe('100.00');
    expect(findMany.mock.calls[0][0].where.OR[0]).toEqual({
      exceptionType: { not: null },
    });
  });

  it('listExceptions judges the deadline at read time, not from the stored flag', async () => {
    const row = (
      id: string,
      status: string,
      type: string | null,
      sla: Date | null,
      net: string | null = null,
    ) => ({
      id,
      status,
      total: { toFixed: () => '100.00' },
      orderedAt: NOW,
      slaDeadline: sla,
      netProfit: net === null ? null : { toFixed: () => net },
      profitMargin: null,
      exceptionType: type,
      exceptionNote: type ? 'stored' : null,
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([
        row('overdue', 'created', null, min(-5)),
        row('soon', 'picking', null, min(30)),
        row('loss-now-late', 'created', 'LOSS_ORDER', min(-1), '-2.00'),
        row('shipped-stale', 'shipped', 'SLA_CRITICAL', min(-60)),
        row('shipped-loss', 'shipped', 'SLA_CRITICAL', min(-60), '-3.00'),
        row('extended', 'created', 'SLA_CRITICAL', min(300)),
        row('stock', 'created', 'STOCK_CONFLICT', min(-5)),
        row('rule', 'created', 'RULE_FLAG', min(300)),
      ]);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const svc = build({ order: { findMany } }, ['c1']);
    const r = await svc
      .listExceptions(user, { page: 1, per_page: 20 })
      .finally(() => vi.useRealTimers());
    expect(r.data.map((x) => [x.id, x.exceptionType, x.exceptionNote])).toEqual(
      [
        ['overdue', 'SLA_CRITICAL', 'Kargo süresi geçti'],
        ['loss-now-late', 'SLA_CRITICAL', 'Kargo süresi geçti'],
        ['soon', 'SLA_CRITICAL', 'Kargo süresine 1 saatten az kaldı'],
        ['stock', 'STOCK_CONFLICT', 'stored'],
        ['shipped-loss', 'LOSS_ORDER', 'Net kâr sıfırın altında'],
        ['rule', 'RULE_FLAG', 'stored'],
      ],
    );
    expect(r.meta.total).toBe(6);
    const arg = findMany.mock.calls[0][0];
    expect(arg.where.companyId).toEqual({ in: ['c1'] });
    expect(arg.where.OR[1].slaDeadline).toEqual({ lt: min(60) });
    expect(arg.where.OR[1].status.in).toContain('created');
    expect(arg.where.OR[1].status.in).not.toContain('shipped');
    // The 500-row cap must keep the most urgent orders.
    expect(arg.orderBy[0]).toEqual({
      slaDeadline: { sort: 'asc', nulls: 'last' },
    });
  });

  it('setEconomics stores the numbers and flags a loss', async () => {
    const update = vi.fn();
    const findFirst = vi.fn().mockResolvedValue({
      status: 'created',
      slaDeadline: null,
      exceptionType: null,
    });
    const svc = build({ order: { findFirst, update } });
    const r = await svc.setEconomics('o1', {
      netProfit: '-3.20',
      profitMargin: '-4.00',
      now: NOW,
    });
    expect(r.exceptionType).toBe('LOSS_ORDER');
    expect(update.mock.calls[0][0].data).toMatchObject({
      netProfit: '-3.20',
      profitMargin: '-4.00',
      exceptionType: 'LOSS_ORDER',
    });
  });

  it('setEconomics stores an unknown profit as null and clears a stale loss flag', async () => {
    const update = vi.fn();
    const svc = build({
      order: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'created',
          slaDeadline: null,
          exceptionType: 'LOSS_ORDER',
        }),
        update,
      },
    });
    const r = await svc.setEconomics('o1', {
      netProfit: null,
      profitMargin: null,
      now: NOW,
    });
    expect(r.exceptionType).toBeNull();
    expect(update.mock.calls[0][0].data).toMatchObject({
      netProfit: null,
      profitMargin: null,
      exceptionType: null,
    });
  });

  it('idsMissingEconomics takes the least recently touched orders first, so orders without a cost do not block the rest', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'o1' }]);
    const count = vi.fn().mockResolvedValue(1);
    const svc = build({ order: { findMany, count } });
    await svc.idsMissingEconomics(user, 50);
    expect(findMany.mock.calls[0][0].orderBy).toEqual([
      { updatedAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('setEconomics clears a stale exception but keeps a manual one', async () => {
    const update = vi.fn();
    const stale = build({
      order: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'created',
          slaDeadline: null,
          exceptionType: 'LOSS_ORDER',
        }),
        update,
      },
    });
    expect(
      (
        await stale.setEconomics('o1', {
          netProfit: '9.00',
          profitMargin: '9.00',
          now: NOW,
        })
      ).exceptionType,
    ).toBeNull();
    expect(update.mock.calls[0][0].data.exceptionType).toBeNull();

    const update2 = vi.fn();
    const manual = build({
      order: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'created',
          slaDeadline: null,
          exceptionType: 'STOCK_CONFLICT',
        }),
        update: update2,
      },
    });
    expect(
      (
        await manual.setEconomics('o1', {
          netProfit: '-1.00',
          profitMargin: '-1.00',
          now: NOW,
        })
      ).exceptionType,
    ).toBe('STOCK_CONFLICT');
    expect(update2.mock.calls[0][0].data).not.toHaveProperty('exceptionType');
  });

  it('setEconomics ignores an unknown order and never flags a shipped one on SLA', async () => {
    const update = vi.fn();
    const none = build({
      order: { findFirst: vi.fn().mockResolvedValue(null), update },
    });
    expect(
      (await none.setEconomics('x', { netProfit: '1', profitMargin: null }))
        .exceptionType,
    ).toBeNull();
    expect(update).not.toHaveBeenCalled();
    const shipped = build({
      order: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'shipped',
          slaDeadline: min(-60),
          exceptionType: null,
        }),
        update,
      },
    });
    expect(
      (
        await shipped.setEconomics('o', {
          netProfit: '5.00',
          profitMargin: '5.00',
          now: NOW,
        })
      ).exceptionType,
    ).toBeNull();
  });
});

describe('OrdersService.packableOrder', () => {
  it('refuses an order that is already PACKED and one that has shipped', async () => {
    const mk = (row: unknown) =>
      build({ order: { findFirst: vi.fn().mockResolvedValue(row) } });
    const base = { id: 'o', companyId: 'c1', items: [] };
    await expect(
      mk({ ...base, status: 'created', packStatus: 'PACKED' }).packableOrder(
        user,
        'o',
      ),
    ).rejects.toMatchObject({ response: { code: 'ALREADY_PACKED' } });
    await expect(
      mk({ ...base, status: 'shipped', packStatus: 'PENDING' }).packableOrder(
        user,
        'o',
      ),
    ).rejects.toMatchObject({ response: { code: 'ORDER_NOT_PACKABLE' } });
  });
});
