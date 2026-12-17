import { describe, expect, it } from 'vitest';
import { describeRule, parsePercent } from './automations';

describe('AIE-03 automation helpers', () => {
  it('parses a percent typed with comma or sign, inside -50..100', () => {
    expect(parsePercent('10')).toBe('10');
    expect(parsePercent(' -12,5 ')).toBe('-12.5');
    expect(parsePercent('+5')).toBe('5');
    expect(parsePercent('100')).toBe('100');
    expect(parsePercent('-50')).toBe('-50');
    for (const bad of ['', '101', '-51', '100,01', 'abc', '1,234', '%5']) {
      expect(parsePercent(bad)).toBeNull();
    }
  });

  it('describes a rule in Turkish', () => {
    expect(
      describeRule({ channel: 'trendyol', stockOperator: 'lte', stockThreshold: 5, percent: '10.00' }),
    ).toBe('Stok 5 veya altındaysa trendyol fiyatı = liste fiyatı +%10');
    expect(
      describeRule({ channel: 'trendyol', stockOperator: 'gte', stockThreshold: 50, percent: '-12.50' }),
    ).toBe('Stok 50 veya üstündeyse trendyol fiyatı = liste fiyatı -%12,5');
    expect(
      describeRule({ channel: 'trendyol', stockOperator: 'gte', stockThreshold: 0, percent: '0.00' }),
    ).toBe('Stok 0 veya üstündeyse trendyol fiyatı = liste fiyatı');
  });
});
