import { describe, expect, it } from 'vitest';
import {
  NAV_SECTIONS,
  NAV_TOP,
  activeNavHref,
  searchNav,
  sectionKeyFor,
  visibleSections,
} from './nav-groups';
import { MARKETPLACE_ORDER, marketplaceFor } from './marketplaces';

describe('nav sections', () => {
  const items = NAV_SECTIONS.flatMap((s) => s.items);
  const all = [...NAV_TOP, ...items].map((i) => i.href);
  const everything = visibleSections(NAV_SECTIONS, { permissions: ['*'], manage: true });

  it('has 2 pinned pages and 9 sections in work order', () => {
    expect(NAV_TOP.map((i) => i.href)).toEqual(['/dashboard', '/ai-assistant']);
    expect(NAV_SECTIONS.map((s) => s.label)).toEqual([
      'Operasyon',
      'Fatura',
      'Müşteri',
      'Ürün Yükleme',
      'Depo & Stok',
      'Satış & Rekabet',
      'Kâr & Zarar',
      'Entegrasyonlar',
      'Sistem Yönetimi',
    ]);
    expect(new Set(NAV_SECTIONS.map((s) => s.key)).size).toBe(9);
  });

  it('keeps every page reachable exactly once', () => {
    expect([...all].sort()).toEqual(
      [
        '/dashboard', '/ai-assistant',
        '/orders', '/packing', '/orders?bulk=label', '/orders/new',
        '/e-invoices', '/orders?bulk=invoice',
        '/qa-reviews', '/customers',
        '/ai-upload', '/products/new', '/products/import', '/products', '/attributes',
        '/stock', '/reports/restock', '/purchasing', '/reports/stock',
        '/buybox', '/competitors', '/campaigns', '/ad-spend',
        '/finance', '/reports/profit', '/reports/settlements', '/reports/analytics', '/reports',
        '/integrations', '/companies',
        '/rules', '/users', '/plan', '/support-access', '/system',
      ].sort(),
    );
    expect(items.find((i) => i.href === '/ai-upload')?.label).toBe('AI Ürün Önerisi');
    expect(items.find((i) => i.href === '/rules')?.label).toBe('Otomasyon ve fiyat kuralları');
  });

  it('leaves pages of the top bar and the developer page out of the menu', () => {
    for (const href of ['/notifications', '/profile', '/ui-kit']) expect(all).not.toContain(href);
  });

  it('keeps the permission of every page', () => {
    const need = Object.fromEntries(items.filter((i) => i.need).map((i) => [i.href, i.need]));
    expect(need).toEqual({
      '/orders/new': 'orders:write',
      '/orders?bulk=label': 'orders:read',
      '/orders?bulk=invoice': 'orders:write',
      '/e-invoices': 'einvoice:manage',
      '/products/new': 'products:write',
      '/products/import': 'products:write',
      '/attributes': 'products:read',
    });
    expect(items.filter((i) => i.manageOnly).map((i) => i.href).sort()).toEqual([
      '/plan',
      '/support-access',
      '/users',
    ]);
  });

  it('hides pages without permission and sections left empty', () => {
    const member = visibleSections(NAV_SECTIONS, { permissions: [], manage: false });
    expect(member.map((s) => s.label)).not.toContain('Fatura');
    const hrefs = member.flatMap((s) => s.items.map((i) => i.href));
    for (const h of ['/users', '/plan', '/support-access', '/orders/new', '/products/new'])
      expect(hrefs).not.toContain(h);
    expect(hrefs).toContain('/orders');
    expect(everything).toHaveLength(9);
  });

  it('marks one page active: the longest matching path', () => {
    expect(activeNavHref('/products/new')).toBe('/products/new');
    expect(activeNavHref('/products/abc')).toBe('/products');
    expect(activeNavHref('/reports')).toBe('/reports');
    expect(activeNavHref('/reports/stock')).toBe('/reports/stock');
    expect(activeNavHref('/orders/123')).toBe('/orders');
    expect(activeNavHref('/companies/1/e-invoice')).toBe('/companies');
    expect(activeNavHref('/automations')).toBe('/rules');
    expect(activeNavHref('/dashboard')).toBe('/dashboard');
    expect(activeNavHref('/ordersx')).toBeNull();
    expect(activeNavHref('/profile')).toBeNull();
  });

  it('finds the section of the active page', () => {
    const label = (p: string) => NAV_SECTIONS.find((s) => s.key === sectionKeyFor(p))?.label;
    expect(label('/reports/stock')).toBe('Depo & Stok');
    expect(label('/reports/profit')).toBe('Kâr & Zarar');
    expect(label('/orders')).toBe('Operasyon');
    expect(label('/automations')).toBe('Sistem Yönetimi');
    expect(sectionKeyFor('/dashboard')).toBeNull();
    expect(sectionKeyFor('/profile')).toBeNull();
  });

  it('searches page and section names with Turkish letters', () => {
    const labels = (q: string) => searchNav(everything, q).flatMap((s) => s.items.map((i) => i.label));
    expect(labels('ETİKET')).toEqual(['Toplu etiket yazdır']);
    expect(labels('fiyat')).toEqual(['Otomasyon ve fiyat kuralları']);
    // A section name match keeps all of its pages.
    expect(searchNav(everything, 'depo')[0].items).toHaveLength(4);
    expect(searchNav(everything, 'olmayan sayfa')).toEqual([]);
    expect(searchNav(everything, '  ')).toEqual(everything);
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
