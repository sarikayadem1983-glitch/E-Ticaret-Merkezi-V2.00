import { describe, expect, it } from 'vitest';
import { STARTER_RULES, simulateRules } from './rules';

describe('simulateRules', () => {
  it('fires only active rules that match and reports a summary', () => {
    const log = simulateRules(STARTER_RULES);
    expect(
      log.some((l) => l.includes('TY-1048213') && l.includes('Zararına Satış')),
    ).toBe(true);
    expect(
      log.some((l) => l.includes('HB-7730021') && l.includes('Kritik Stok')),
    ).toBe(true);
    expect(log.some((l) => l.includes('Ağır Desi'))).toBe(false); // pasif
    expect(log.at(-1)).toContain('Gerçek veri değişmedi');
  });

  it('is silent when every rule is off', () => {
    const off = STARTER_RULES.map((r) => ({ ...r, active: false }));
    expect(simulateRules(off)).toHaveLength(1);
  });
});
