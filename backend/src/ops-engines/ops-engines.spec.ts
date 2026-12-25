import { describe, expect, it } from 'vitest';
import {
  calculateEconomics,
  detectException,
  estimatedReturnCost,
  shipByDeadline,
  slaRadar,
  sortExceptions,
} from './order-economics.js';
import { buildPickingList } from './picking-list.js';
import {
  conditionMatches,
  evaluate,
  simulate,
  validateRuleShape,
  type EngineRule,
} from './rules-engine.js';
import {
  atp,
  daysUntilStockout,
  salesVelocity,
  stockoutSeverity,
} from './stock-atp.js';

const NOW = new Date('2026-12-20T12:00:00Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

describe('calculateEconomics', () => {
  it('subtracts every cost line and rounds half up', () => {
    const e = calculateEconomics({
      amount: '200.00',
      cogs: '90',
      commissionRatePct: '15',
      shippingCost: '25.50',
      packagingCost: '18',
      estimatedReturnCost: '0.89',
      acosCost: '5',
    });
    expect(e.commission).toBe('30.00');
    expect(e.netProfit).toBe('30.61');
    expect(e.profitMargin).toBe('15.31');
  });

  it('gives a negative net and no margin for a zero amount', () => {
    const loss = calculateEconomics({
      amount: '50',
      cogs: '60',
      commissionRatePct: '10',
      shippingCost: '10',
      packagingCost: '0',
      estimatedReturnCost: '0',
      acosCost: '0',
    });
    expect(loss.netProfit).toBe('-25.00');
    expect(loss.profitMargin).toBe('-50.00');
    expect(
      calculateEconomics({
        amount: '0',
        cogs: '0',
        commissionRatePct: '0',
        shippingCost: '0',
        packagingCost: '0',
        estimatedReturnCost: '0',
        acosCost: '0',
      }).profitMargin,
    ).toBeNull();
  });

  it('estimates the return share from the shipping cost', () => {
    expect(estimatedReturnCost('25.50', '3.5')).toBe('0.89');
  });
});

describe('shipByDeadline', () => {
  it('is exactly 24 hours after the order and leaves the input untouched', () => {
    const ordered = new Date('2026-12-31T22:30:00Z');
    expect(shipByDeadline(ordered)).toEqual(new Date('2027-01-01T22:30:00Z'));
    expect(ordered).toEqual(new Date('2026-12-31T22:30:00Z'));
  });

  // 2026-12-26 is a Saturday; Istanbul is UTC+3.
  it.each([
    [
      'Friday 23:30 ends on Saturday',
      '2026-12-25T20:30:00Z',
      '2026-12-26T20:30:00Z',
    ],
    [
      'Saturday 00:00 ends before Sunday starts',
      '2026-12-25T21:00:00Z',
      '2026-12-26T21:00:00Z',
    ],
    [
      'Saturday 14:00 ends on Monday 14:00',
      '2026-12-26T11:00:00Z',
      '2026-12-28T11:00:00Z',
    ],
    [
      'Sunday 01:00 (still Saturday in UTC) counts from Monday',
      '2026-12-26T22:00:00Z',
      '2026-12-28T21:00:00Z',
    ],
    [
      'Sunday 10:00 counts from Monday 00:00',
      '2026-12-27T07:00:00Z',
      '2026-12-28T21:00:00Z',
    ],
    [
      'Monday 00:30 (still Sunday in UTC) is a normal day',
      '2026-12-27T21:30:00Z',
      '2026-12-28T21:30:00Z',
    ],
  ])('does not count Sunday: %s', (_name, ordered, deadline) => {
    expect(shipByDeadline(new Date(ordered))).toEqual(new Date(deadline));
  });
});

describe('detectException', () => {
  const base = {
    netProfit: '10',
    slaDeadline: at(300),
    shipped: false,
    cancelled: false,
    addressComplete: true,
  };
  it('flags an SLA under one hour, and an overdue one', () => {
    expect(detectException({ ...base, slaDeadline: at(30) }, NOW)?.type).toBe(
      'SLA_CRITICAL',
    );
    expect(detectException({ ...base, slaDeadline: at(-5) }, NOW)?.note).toBe(
      'Kargo süresi geçti',
    );
    expect(detectException(base, NOW)).toBeNull();
  });
  it('ignores shipped and cancelled orders', () => {
    expect(
      detectException({ ...base, slaDeadline: at(5), shipped: true }, NOW),
    ).toBeNull();
    expect(
      detectException(
        { ...base, slaDeadline: at(5), cancelled: true, netProfit: '-5' },
        NOW,
      ),
    ).toBeNull();
  });
  it('flags a loss and a missing address, SLA first', () => {
    expect(detectException({ ...base, netProfit: '-0.01' }, NOW)?.type).toBe(
      'LOSS_ORDER',
    );
    expect(
      detectException({ ...base, addressComplete: false }, NOW)?.type,
    ).toBe('MISSING_ADDRESS');
    expect(
      detectException({ ...base, netProfit: '-9', slaDeadline: at(10) }, NOW)
        ?.type,
    ).toBe('SLA_CRITICAL');
    expect(
      detectException({ ...base, netProfit: null, addressComplete: null }, NOW),
    ).toBeNull();
  });
});

describe('slaRadar and sortExceptions', () => {
  it('counts cumulative buckets and overdue', () => {
    const r = slaRadar(
      [
        { slaDeadline: at(30), shipped: false, cancelled: false },
        { slaDeadline: at(180), shipped: false, cancelled: false },
        { slaDeadline: at(420), shipped: false, cancelled: false },
        { slaDeadline: at(900), shipped: false, cancelled: false },
        { slaDeadline: at(-10), shipped: false, cancelled: false },
        { slaDeadline: at(10), shipped: true, cancelled: false },
        { slaDeadline: null, shipped: false, cancelled: false },
      ],
      NOW,
    );
    expect(r).toEqual({ under1h: 2, under4h: 3, under8h: 4, overdue: 1 });
  });
  it('orders by urgency (RULE_FLAG last), deadline, then loss', () => {
    const rows = sortExceptions([
      {
        id: 'rf-late',
        exceptionType: 'RULE_FLAG' as const,
        slaDeadline: at(5),
        netProfit: '-500',
      },
      {
        id: 'a',
        exceptionType: 'LOSS_ORDER' as const,
        slaDeadline: null,
        netProfit: '-5',
      },
      {
        id: 'b',
        exceptionType: 'LOSS_ORDER' as const,
        slaDeadline: null,
        netProfit: '-50',
      },
      {
        id: 'addr',
        exceptionType: 'MISSING_ADDRESS' as const,
        slaDeadline: null,
        netProfit: '10',
      },
      {
        id: 'stock',
        exceptionType: 'STOCK_CONFLICT' as const,
        slaDeadline: null,
        netProfit: '10',
      },
      {
        id: 'c',
        exceptionType: 'SLA_CRITICAL' as const,
        slaDeadline: at(40),
        netProfit: '1',
      },
      {
        id: 'd',
        exceptionType: 'SLA_CRITICAL' as const,
        slaDeadline: at(10),
        netProfit: '1',
      },
      {
        id: 'rf-early',
        exceptionType: 'RULE_FLAG' as const,
        slaDeadline: at(2),
        netProfit: '10',
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual([
      'd',
      'c',
      'stock',
      'addr',
      'b',
      'a',
      'rf-early',
      'rf-late',
    ]);
  });
});

describe('stock ATP', () => {
  it('never goes below zero and forecasts stock-out', () => {
    expect(atp(10, 3, 2)).toBe(5);
    expect(atp(2, 3, 2)).toBe(0);
    expect(salesVelocity(28)).toBe(2);
    expect(salesVelocity(0)).toBe(0);
    expect(daysUntilStockout(5, 2)).toBe(2);
    expect(daysUntilStockout(5, 0)).toBeNull();
    expect(stockoutSeverity(2)).toBe('critical');
    expect(stockoutSeverity(9)).toBe('warning');
    expect(stockoutSeverity(30)).toBe('ok');
    expect(stockoutSeverity(null)).toBe('none');
  });
});

describe('buildPickingList', () => {
  it('sums quantities by SKU and sorts by shelf', () => {
    const rows = buildPickingList([
      {
        orderId: 'o1',
        sku: 'B',
        name: 'B',
        barcode: '2',
        quantity: 1,
        location: 'A-02',
      },
      {
        orderId: 'o1',
        sku: 'A',
        name: 'A',
        barcode: '1',
        quantity: 2,
        location: 'A-10',
      },
      { orderId: 'o2', sku: 'A', name: 'A', barcode: '1', quantity: 3 },
      { orderId: 'o3', sku: 'C', name: 'C', barcode: null, quantity: 0 },
    ]);
    expect(rows.map((r) => [r.sku, r.quantity, r.orderIds])).toEqual([
      ['B', 1, ['o1']],
      ['A', 5, ['o1', 'o2']],
    ]);
  });
});

const rule = (over: Partial<EngineRule>): EngineRule => ({
  id: 'r',
  name: 'R',
  category: 'FINANCE',
  isActive: true,
  priority: 10,
  conditions: [{ field: 'profit_margin', operator: '<', value: 10 }],
  actions: [{ type: 'HOLD_INVOICE' }],
  ...over,
});

describe('rules engine', () => {
  it('does not match unknown facts or mismatched types', () => {
    expect(conditionMatches({ field: 'x', operator: '<', value: 1 }, {})).toBe(
      false,
    );
    expect(
      conditionMatches({ field: 'x', operator: '<', value: 1 }, { x: null }),
    ).toBe(false);
    expect(
      conditionMatches({ field: 'x', operator: '<', value: 1 }, { x: 'a' }),
    ).toBe(false);
    expect(
      conditionMatches({ field: 'x', operator: '==', value: 'a' }, { x: 'a' }),
    ).toBe(true);
  });
  it('runs only active rules of the category by priority and needs all conditions', () => {
    const rules = [
      rule({ id: 'late', name: 'Z', priority: 5 }),
      rule({ id: 'first', name: 'A', priority: 1 }),
      rule({ id: 'off', isActive: false }),
      rule({ id: 'other', category: 'SHIPPING' }),
      rule({
        id: 'both',
        conditions: [
          { field: 'profit_margin', operator: '<', value: 10 },
          { field: 'desi', operator: '>', value: 10 },
        ],
      }),
    ];
    const hits = evaluate(rules, { profit_margin: 4, desi: 3 }, 'FINANCE');
    expect(hits.map((h) => h.ruleId)).toEqual(['first', 'late']);
  });
  it('dry run describes actions and writes nothing', () => {
    const lines = simulate(
      [
        rule({
          actions: [
            { type: 'HOLD_INVOICE' },
            { type: 'FLAG_EXCEPTION', note: 'Marj < %10' },
          ],
        }),
      ],
      [
        { id: 'o1', label: 'TY-1', facts: { profit_margin: 3 } },
        { id: 'o2', label: 'TY-2', facts: { profit_margin: 40 } },
      ],
    );
    expect(lines.map((l) => l.action)).toEqual([
      'Faturayı durdur',
      'İstisna kuyruğuna al: Marj < %10',
    ]);
    expect(lines.every((l) => l.entityId === 'o1')).toBe(true);
  });
  it('scopes rules with companyId to matching company entities only', () => {
    const rules = [
      rule({
        id: 'c1-only',
        name: 'Firma 1',
        priority: 1,
        companyId: 'c1',
        actions: [{ type: 'FLAG_EXCEPTION', note: 'Yalnız C1' }],
      }),
      rule({
        id: 'all',
        name: 'Genel',
        priority: 2,
        companyId: null,
        actions: [{ type: 'FLAG_EXCEPTION', note: 'Genel' }],
      }),
    ];
    expect(
      evaluate(rules, { profit_margin: 3 }, undefined, 'c1').map(
        (h) => h.ruleId,
      ),
    ).toEqual(['c1-only', 'all']);
    expect(
      evaluate(rules, { profit_margin: 3 }, undefined, 'c2').map(
        (h) => h.ruleId,
      ),
    ).toEqual(['all']);
    expect(evaluate(rules, { profit_margin: 3 }).map((h) => h.ruleId)).toEqual([
      'all',
    ]);

    const lines = simulate(rules, [
      { id: 'o1', label: 'O1', companyId: 'c1', facts: { profit_margin: 3 } },
      { id: 'o2', label: 'O2', companyId: 'c2', facts: { profit_margin: 3 } },
    ]);
    expect(lines.map((l) => `${l.entityId}:${l.ruleId}`)).toEqual([
      'o1:c1-only',
      'o1:all',
      'o2:all',
    ]);
  });

  it('validates rule payloads', () => {
    expect(
      validateRuleShape(
        [{ field: 'desi', operator: '>', value: 10 }],
        [{ type: 'SET_CARRIER' }],
      ),
    ).toBeNull();
    expect(validateRuleShape([], [{ type: 'HOLD_INVOICE' }])).toMatch(
      /conditions/,
    );
    expect(
      validateRuleShape(
        [{ field: 'DROP TABLE', operator: '>', value: 1 }],
        [{ type: 'HOLD_INVOICE' }],
      ),
    ).toMatch(/field/);
    expect(
      validateRuleShape(
        [{ field: 'a', operator: '~', value: 1 }],
        [{ type: 'HOLD_INVOICE' }],
      ),
    ).toMatch(/operator/);
    expect(
      validateRuleShape(
        [{ field: 'a', operator: '<', value: 1 }],
        [{ type: 'DELETE_ALL' }],
      ),
    ).toMatch(/action/);
  });
});
