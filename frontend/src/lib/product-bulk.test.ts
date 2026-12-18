import { describe, expect, it } from 'vitest';
import { applyPercent, fromCents, newListPrice, toCents } from './product-bulk';

describe('product bulk price math', () => {
  it('parses and formats cents', () => {
    expect(toCents('199.9')).toBe(19990);
    expect(toCents('1')).toBe(100);
    expect(toCents('1.234')).toBeNull();
    expect(toCents('abc')).toBeNull();
    expect(fromCents(19990)).toBe('199.90');
    expect(fromCents(5)).toBe('0.05');
  });

  it('applies percentages exactly and rounds half up', () => {
    expect(applyPercent('100.00', '10')).toBe('110.00');
    expect(applyPercent('100.00', '-10')).toBe('90.00');
    expect(applyPercent('999.00', '20')).toBe('1198.80');
    expect(applyPercent('0.05', '10')).toBe('0.06'); // 0.055 -> 0.06
    expect(applyPercent('10.00', '12.5')).toBe('11.25');
  });

  it('rejects invalid input and non-positive results', () => {
    expect(applyPercent('x', '10')).toBeNull();
    expect(applyPercent('100.00', 'x')).toBeNull();
    expect(applyPercent('100.00', '-100')).toBeNull();
  });

  it('computes the new list price per mode', () => {
    expect(newListPrice('100.00', { mode: 'set', amount: '79.90' })).toBe('79.90');
    expect(newListPrice(null, { mode: 'set', amount: '79.90' })).toBe('79.90');
    expect(newListPrice(null, { mode: 'percent', pct: '10' })).toBeNull();
    expect(newListPrice('50.00', { mode: 'percent', pct: '10' })).toBe('55.00');
    expect(newListPrice('50.00', { mode: 'set', amount: '0' })).toBeNull();
  });
});
