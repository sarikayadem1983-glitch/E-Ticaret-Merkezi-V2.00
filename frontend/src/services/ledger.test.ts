import { describe, expect, it } from 'vitest';
import { CATEGORY_LABEL, normalizeCategory, parseAmount } from './ledger';

describe('ledger helpers', () => {
  it('names the return shipping category as requested', () => {
    expect(CATEGORY_LABEL.RETURN_SHIPPING).toBe('İade dönen kargo bedeli');
  });
  it('return shipping cannot stay selected on income', () => {
    expect(normalizeCategory('INCOME', 'RETURN_SHIPPING')).toBe('GENERAL');
    expect(normalizeCategory('EXPENSE', 'RETURN_SHIPPING')).toBe('RETURN_SHIPPING');
    expect(normalizeCategory('INCOME', 'GENERAL')).toBe('GENERAL');
  });
  it('parses amounts with comma or dot and rejects bad input', () => {
    expect(parseAmount('2500')).toBe(2500);
    expect(parseAmount(' 49,90 ')).toBe(49.9);
    for (const bad of ['', 'abc', '0', '-3', '100000000'])
      expect(parseAmount(bad), bad).toBeNull();
  });
});
