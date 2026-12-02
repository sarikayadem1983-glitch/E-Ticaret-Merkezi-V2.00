import { describe, expect, it } from 'vitest';
import { allowedActions, INVOICE_NO, UNSUPPLIED_REASONS } from './trendyol-status';

describe('Trendyol status actions (INT-TY-03c)', () => {
  it('offers only what the backend accepts', () => {
    expect(allowedActions('created')).toEqual(['picking', 'invoiced', 'unsupplied']);
    expect(allowedActions('picking')).toEqual(['invoiced', 'unsupplied']);
    expect(allowedActions('repack')).toEqual(['picking', 'invoiced']);
    expect(allowedActions('invoiced')).toEqual([]);
    expect(allowedActions('shipped')).toEqual([]);
    expect(allowedActions('cancelled')).toEqual([]);
  });

  it('checks the invoice number like the backend', () => {
    expect(INVOICE_NO.test('DAP2026000000034')).toBe(true);
    expect(INVOICE_NO.test('dap2026000000034')).toBe(false);
    expect(INVOICE_NO.test('DAP1999000000034')).toBe(false);
    expect(INVOICE_NO.test('DAP202600000003')).toBe(false);
  });

  it('lists the seven Trendyol reasons', () => {
    expect(UNSUPPLIED_REASONS.map((r) => r.id)).toEqual([500, 501, 502, 503, 504, 505, 506]);
  });
});
