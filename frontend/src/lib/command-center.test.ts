import { describe, expect, it } from 'vitest';
import { buildTasks, headline, slaBars, weekBars } from './command-center';

const radar = { overdue: 0, under1h: 1, under4h: 2, under8h: 5, noDeadline: 0 };
const NOW = Date.parse('2026-12-28T06:40:00Z');
const none = {
  now: NOW,
  exceptions: [],
  newOrders: null,
  pendingShipment: null,
  packing: null,
  invoices: null,
  questions: null,
  lowStock: null,
  buyboxLost: null,
  integrationErrors: null,
};
const exception = {
  id: 'o1',
  channel: 'trendyol',
  externalOrderNo: '123',
  slaDeadline: '2026-12-28T07:50:00Z',
  exceptionType: 'SLA_CRITICAL',
  exceptionNote: null,
};

describe('headline', () => {
  it('names the most urgent shipping work; radar buckets are cumulative', () => {
    expect(headline(radar)).toBe('2 sipariş 4 saat içinde kargoya verilmeli');
    expect(headline({ ...radar, overdue: 1, under4h: 3 })).toBe('1 siparişin kargo süresi geçti');
    expect(headline({ ...radar, under1h: 0, under4h: 0 })).toBe('5 sipariş 8 saat içinde kargoya verilmeli');
    expect(headline({ overdue: 0, under1h: 0, under4h: 0, under8h: 0, noDeadline: 0 })).toBe(
      'Önümüzdeki 8 saatte süresi dolan sipariş yok',
    );
  });
  it('never claims "no work" when the radar is unknown', () => {
    expect(headline(undefined)).toBe('Komuta Merkezi');
  });
});

describe('slaBars', () => {
  it('turns cumulative buckets into separate ones', () => {
    expect(slaBars({ overdue: 1, under1h: 2, under4h: 3, under8h: 6, noDeadline: 4 }).map((b) => [b.label, b.count])).toEqual([
      ['Geciken', 1],
      ['4 saat içinde', 2],
      ['8 saat içinde', 3],
      ['Süresi belirsiz', 4],
    ]);
  });
  it('scales to the largest bucket and is all zero when empty', () => {
    const bars = slaBars({ overdue: 0, under1h: 0, under4h: 2, under8h: 6, noDeadline: 0 });
    expect(bars.map((b) => b.percent)).toEqual([0, 50, 100, 0]);
    expect(slaBars({ overdue: 0, under1h: 0, under4h: 0, under8h: 0, noDeadline: 0 }).every((b) => b.percent === 0)).toBe(true);
  });
});

describe('weekBars', () => {
  it('always returns 7 days ending today, with missing days as zero', () => {
    const bars = weekBars('2026-12-28', [
      { key: '2026-12-26', currency: 'TRY', revenue: '200.00' },
      { key: '2026-12-28', currency: 'TRY', revenue: '50.00' },
      { key: '2026-12-28', currency: 'USD', revenue: '999.00' },
    ], 'TRY');
    expect(bars.map((b) => b.label)).toEqual(['Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz', 'Bugün']);
    expect(bars.map((b) => b.percent)).toEqual([0, 0, 0, 0, 100, 0, 25]);
    expect(bars[6]).toMatchObject({ day: '2026-12-28', amount: '50.00' });
    expect(bars[0]).toMatchObject({ day: '2026-12-22', amount: '0' });
  });
});

describe('buildTasks', () => {
  it('names the kind of warning next to its note even when a deadline is known', () => {
    const [task] = buildTasks({
      ...none,
      exceptions: [{ ...exception, exceptionType: 'RULE_FLAG', exceptionNote: 'Marj düşük' }],
    });
    expect(task.sub).toBe('Kural uyarısı · Marj düşük');
    expect(task.when).toBe('1 sa 10 dk kaldı');
  });
  it('leaves out unknown (null) and zero counts', () => {
    expect(buildTasks(none)).toEqual([]);
    expect(buildTasks({ ...none, newOrders: 0, questions: 0, lowStock: 0 })).toEqual([]);
  });
  it('puts exceptions first, then counts in work order', () => {
    const tasks = buildTasks({
      ...none,
      exceptions: [exception],
      newOrders: 12,
      packing: 8,
      invoices: 7,
      questions: 3,
      lowStock: 4,
      buyboxLost: 2,
      integrationErrors: 1,
    });
    expect(tasks.map((t) => t.kind)).toEqual(['kargo', 'paket', 'siparis', 'fatura', 'soru', 'diger', 'diger', 'diger']);
    expect(tasks[0]).toMatchObject({ title: '123', when: '1 sa 10 dk kaldı', href: '/orders/o1', channel: 'trendyol' });
    expect(tasks.map((t) => t.href).slice(1)).toEqual([
      '/packing', '/orders', '/orders?bulk=invoice', '/qa-reviews', '/reports/restock', '/buybox', '/integrations',
    ]);
    expect(tasks[1].title).toBe('8 sipariş paketlenecek');
  });
  it('shows a late order as late and an order without a deadline without a time', () => {
    const [late] = buildTasks({ ...none, exceptions: [{ ...exception, slaDeadline: '2026-12-28T06:05:00Z' }] });
    expect(late).toMatchObject({ when: '35 dk gecikti', tone: 'red' });
    const [loss] = buildTasks({ ...none, exceptions: [{ ...exception, exceptionType: 'LOSS_ORDER', slaDeadline: null }] });
    expect(loss).toMatchObject({ kind: 'diger', when: 'Zararına sipariş' });
  });
  it('offers clearing only on rule flags', () => {
    const [flag] = buildTasks({ ...none, exceptions: [{ ...exception, exceptionType: 'RULE_FLAG' }] });
    expect(flag.clearId).toBe('o1');
    expect(buildTasks({ ...none, exceptions: [exception] })[0].clearId).toBeUndefined();
  });
  it('adds the waiting shipments as one row in the shipping group', () => {
    const tasks = buildTasks({ ...none, exceptions: [exception], pendingShipment: 5, newOrders: 1 });
    expect(tasks.map((t) => t.kind)).toEqual(['kargo', 'kargo', 'siparis']);
    expect(tasks[1].title).toBe('5 sipariş kargoya verilecek');
  });
  it('writes a capped packing count as "100+"', () => {
    expect(buildTasks({ ...none, packing: 100 })[0].title).toBe('100+ sipariş paketlenecek');
  });
  it('adds an out-of-stock row linking to /stock when outOfStock > 0', () => {
    expect(buildTasks({ ...none, outOfStock: 0 })).toEqual([]);
    expect(buildTasks({ ...none, outOfStock: null })).toEqual([]);
    const [task] = buildTasks({ ...none, outOfStock: 3 });
    expect(task).toMatchObject({
      kind: 'diger',
      title: '3 varyantta stok yok',
      tone: 'red',
      href: '/stock',
    });
  });
});
