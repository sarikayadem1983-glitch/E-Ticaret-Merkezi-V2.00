import { describe, expect, it } from 'vitest';
import {
  ACTION_PRESETS,
  CONDITION_PRESETS,
  describeAction,
  describeCondition,
} from './rules';

describe('rule text', () => {
  it('describes known conditions and falls back to the raw field', () => {
    expect(
      describeCondition({ field: 'profit_margin', operator: '<', value: 10 }),
    ).toBe('Net kâr marjı (%) < 10');
    expect(
      describeCondition({ field: 'desi', operator: '>=', value: 20 }),
    ).toBe('Desi ≥ 20');
    expect(
      describeCondition({ field: 'x_y', operator: '==', value: 'a' }),
    ).toBe('x_y = a');
  });

  it('describes every action the starter rules use', () => {
    expect(describeAction({ type: 'HOLD_INVOICE' })).toBe('Faturayı durdur');
    expect(
      describeAction({ type: 'SET_CARRIER', carrier: 'Yurtiçi Kargo' }),
    ).toBe('Kargoyu Yurtiçi Kargo yap');
    expect(describeAction({ type: 'RAISE_PRICE_PERCENT', value: 10 })).toBe(
      'Fiyatı %10 artır',
    );
    expect(describeAction({ type: 'UNKNOWN' })).toBe('UNKNOWN');
  });

  it('dialog presets only produce shapes the backend accepts', () => {
    for (const p of Object.values(CONDITION_PRESETS)) {
      expect(['ORDER', 'SHIPPING', 'CATALOG', 'FINANCE']).toContain(p.category);
      expect(p.condition.field).toMatch(/^[a-z_0-9]+$/);
    }
    for (const a of Object.values(ACTION_PRESETS)) {
      expect(a.action.type).toMatch(/^[A-Z_]+$/);
    }
  });
});
