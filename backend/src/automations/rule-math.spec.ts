import { describe, expect, it } from 'vitest';
import { PERCENT_PATTERN, proposePrice, stockMatches } from './rule-math.js';

const tl = (amount: string) => ({ amount, currency: 'TRY' });

describe('AIE-03 rule math', () => {
  it('derives the channel price from the list price, rounded half-up to kuruş', () => {
    expect(proposePrice(tl('100.00'), null, '10')).toEqual({
      amount: '110.00',
    });
    expect(proposePrice(tl('99.99'), null, '-12.5')).toEqual({
      amount: '87.49',
    });
    expect(proposePrice(tl('0.05'), null, '-50')).toEqual({ amount: '0.03' });
    expect(proposePrice(tl('100.00'), tl('90.00'), '0')).toEqual({
      amount: '100.00',
    });
  });

  it('proposes nothing when the price would not change', () => {
    expect(proposePrice(tl('100.00'), tl('110.00'), '10')).toEqual({
      skip: 'unchanged',
    });
  });

  it('never proposes zero, negative or out-of-column amounts', () => {
    expect(proposePrice(tl('0.00'), null, '10')).toEqual({ skip: 'guard' });
    expect(proposePrice(tl('9999999999.00'), null, '100')).toEqual({
      skip: 'guard',
    });
    // Percent outside the allowed range is refused even if it reached the math.
    expect(proposePrice(tl('100.00'), null, '-100')).toEqual({ skip: 'guard' });
    expect(proposePrice(tl('100.00'), null, '101')).toEqual({ skip: 'guard' });
  });

  it('refuses a target more than 2x away from the current channel price', () => {
    expect(proposePrice(tl('100.00'), tl('49.99'), '0')).toEqual({
      skip: 'guard',
    });
    expect(proposePrice(tl('100.00'), tl('50.00'), '0')).toEqual({
      amount: '100.00',
    });
    expect(proposePrice(tl('100.00'), tl('200.01'), '0')).toEqual({
      skip: 'guard',
    });
    expect(proposePrice(tl('100.00'), tl('200.00'), '0')).toEqual({
      amount: '100.00',
    });
  });

  it('only works in TRY', () => {
    expect(
      proposePrice({ amount: '10.00', currency: 'USD' }, null, '10'),
    ).toEqual({ skip: 'currency' });
    expect(
      proposePrice(tl('10.00'), { amount: '10.00', currency: 'EUR' }, '10'),
    ).toEqual({ skip: 'currency' });
  });

  it('matches the stock condition inclusively', () => {
    expect(stockMatches('lte', 5, 5)).toBe(true);
    expect(stockMatches('lte', 5, 6)).toBe(false);
    expect(stockMatches('gte', 5, 5)).toBe(true);
    expect(stockMatches('gte', 5, 4)).toBe(false);
  });

  it('accepts percent strings with at most two decimals', () => {
    for (const ok of ['0', '10', '-50', '100', '-12.5', '7.25'])
      expect(PERCENT_PATTERN.test(ok)).toBe(true);
    for (const bad of ['', '10%', '1.234', '+5', 'abc', '1,5', '1000'])
      expect(PERCENT_PATTERN.test(bad)).toBe(false);
  });
});
