import { describe, expect, it } from 'vitest';
import { COMPETITORS, INTEGRATIONS, RECON, reconStatus, trend } from './ops';

describe('ops mock services', () => {
  it('lists the 13 marketplaces once', () => {
    expect(new Set(INTEGRATIONS.map((i) => i.code)).size).toBe(13);
  });
  it('flags a reconciliation difference', () => {
    expect(reconStatus(RECON[0])).toEqual({ diff: 0, label: 'Eşleşti' });
    expect(reconStatus(RECON[1])).toEqual({ diff: -169.25, label: 'Fark var' });
  });
  it('derives a trend from daily vs weekly average', () => {
    expect(trend(COMPETITORS[0])).toBe('up');
    expect(trend({ ...COMPETITORS[1], daily: 17, weekly: 119 })).toBe('flat');
    expect(trend({ ...COMPETITORS[2], daily: 5 })).toBe('down');
  });
});
