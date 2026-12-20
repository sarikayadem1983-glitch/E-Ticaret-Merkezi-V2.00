import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, PORTAL_COUNT } from './nav-groups';
import { MARKETPLACE_ORDER, marketplaceFor } from './marketplaces';

describe('nav groups', () => {
  const items = NAV_GROUPS.flatMap((g) => g.items);
  const children = items.flatMap((i) => i.children ?? []);

  it('has 5 groups and 16 main menus with unique hrefs', () => {
    expect(NAV_GROUPS).toHaveLength(5);
    expect(PORTAL_COUNT).toBe(16);
    const hrefs = items.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('keeps every old page reachable as a submenu, none twice', () => {
    const all = [...items.map((i) => i.href), ...children.map((c) => c.href)];
    expect(new Set(all).size).toBe(all.length);
    for (const page of [
      '/companies',
      '/products',
      '/purchasing',
      '/ad-spend',
      '/automations',
      '/notifications',
      '/profile',
      '/users',
      '/plan',
      '/support-access',
      '/reports/profit',
      '/orders/new',
    ]) {
      expect(all, page).toContain(page);
    }
  });

  it('marks user-management submenus manage-only', () => {
    for (const href of ['/users', '/plan', '/support-access']) {
      expect(children.find((c) => c.href === href)?.manageOnly).toBe(true);
    }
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
