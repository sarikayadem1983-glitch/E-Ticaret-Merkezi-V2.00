import { describe, expect, it } from 'vitest';
import { usageRows } from './plans';

describe('usageRows (SUB-01)', () => {
  it('computes percent, unlimited and full', () => {
    const rows = usageRows(
      { companies: 1, channelAccounts: 2, products: 100, users: null },
      { companies: 1, channelAccounts: 0, products: 250, users: 7 },
    );
    expect(rows.map((r) => [r.key, r.percent, r.full])).toEqual([
      ['companies', 100, true],
      ['channelAccounts', 0, false],
      ['products', 100, true],
      ['users', null, false],
    ]);
  });
});
