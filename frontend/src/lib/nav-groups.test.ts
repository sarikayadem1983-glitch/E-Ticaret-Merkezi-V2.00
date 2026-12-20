import { describe, expect, it } from 'vitest';
import { EXTRA_ITEMS, NAV_GROUPS, PORTAL_COUNT } from './nav-groups';
import { MARKETPLACE_ORDER, marketplaceFor } from './marketplaces';

describe('nav groups', () => {
  it('has 5 groups and 16 portals with unique hrefs', () => {
    expect(NAV_GROUPS).toHaveLength(5);
    expect(PORTAL_COUNT).toBe(16);
    const hrefs = [...NAV_GROUPS.flatMap((g) => g.items), ...EXTRA_ITEMS].map(
      (i) => i.href,
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('marketplaces', () => {
  it('knows 13 marketplaces and resolves channel text', () => {
    expect(MARKETPLACE_ORDER).toHaveLength(13);
    expect(marketplaceFor('Trendyol')?.abbr).toBe('TY');
    expect(marketplaceFor('Amazon TR')?.code).toBe('amazon');
    expect(marketplaceFor('PTT AVM')?.code).toBe('pttavm');
    expect(marketplaceFor('bilinmeyen')).toBeNull();
    expect(marketplaceFor(null)).toBeNull();
  });
});
