import { describe, expect, it } from 'vitest';
import { COMPETITORS, trend } from './ops';

describe('ops mock services', () => {
  it('derives a trend from daily vs weekly average', () => {
    expect(trend(COMPETITORS[0])).toBe('up');
    expect(trend({ ...COMPETITORS[1], daily: 17, weekly: 119 })).toBe('flat');
    expect(trend({ ...COMPETITORS[2], daily: 5 })).toBe('down');
  });
});
