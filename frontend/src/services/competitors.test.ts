import { describe, expect, it } from 'vitest';
import { safeUrl, trend, type CompetitorMetrics } from './competitors';

const m = (o: Partial<CompetitorMetrics>): CompetitorMetrics => ({
  latestPrice: null,
  latestStock: null,
  lastCapturedAt: null,
  salesDaily: 0,
  salesWeekly: 0,
  salesMonthly: 0,
  priceChangePct: null,
  stockMove: null,
  snapshotCount: 0,
  ...o,
});

describe('trend', () => {
  it('compares today against the weekly average pace', () => {
    expect(trend(m({ salesDaily: 12, salesWeekly: 42 }))).toBe('up');
    expect(trend(m({ salesDaily: 6, salesWeekly: 42 }))).toBe('flat');
    expect(trend(m({ salesDaily: 1, salesWeekly: 42 }))).toBe('down');
    expect(trend(m({}))).toBe('flat');
  });
});

describe('safeUrl', () => {
  it('keeps http(s) links and refuses every other scheme', () => {
    expect(safeUrl('https://example.com/p?id=1')).toBe(
      'https://example.com/p?id=1',
    );
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,x')).toBeNull();
    expect(safeUrl('not a url')).toBeNull();
    expect(safeUrl(null)).toBeNull();
  });
});
