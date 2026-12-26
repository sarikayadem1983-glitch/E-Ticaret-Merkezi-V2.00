import { describe, expect, it } from 'vitest';
import {
  ACTION_PRESETS,
  CONDITION_PRESETS,
  applyResultMessage,
  describeAction,
  describeCondition,
  isSupportedAction,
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
    ).toBe('Kargo öner: Yurtiçi Kargo');
    expect(describeAction({ type: 'RAISE_PRICE_PERCENT', value: 10 })).toBe(
      'Fiyatı %10 artır',
    );
    expect(describeAction({ type: 'UNKNOWN' })).toBe('UNKNOWN');
  });

  it('marks every action as supported for manual apply', () => {
    expect(isSupportedAction({ type: 'FLAG_EXCEPTION' })).toBe(true);
    expect(isSupportedAction({ type: 'HOLD_INVOICE' })).toBe(true);
    expect(isSupportedAction({ type: 'SET_CARRIER' })).toBe(true);
    expect(isSupportedAction({ type: 'RAISE_PRICE_PERCENT' })).toBe(true);
    expect(isSupportedAction({ type: 'ADD_TITLE_SUFFIX' })).toBe(true);
  });

  it('formats apply result counts for the notification', () => {
    expect(
      applyResultMessage({
        rules: 2,
        orders: 15,
        flagged: 3,
        alreadyFlagged: 1,
        skippedByLog: 4,
        held: 5,
        carriersSuggested: 9,
        priceSuggestions: 6,
        titleSuffixAdded: 7,
        titleSuffixRemoved: 8,
        unsupportedActions: 2,
      }),
    ).toMatch(
      /3 işaretlendi.*5 fatura durduruldu, 9 kargo önerisi.*6 fiyat önerisi.*7 başlık eki eklendi, 8 kaldırıldı.*2 desteklenmeyen aksiyon/,
    );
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
