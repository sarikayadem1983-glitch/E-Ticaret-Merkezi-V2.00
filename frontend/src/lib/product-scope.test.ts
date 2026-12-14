import { describe, expect, it } from 'vitest';
import {
  isPageInScope,
  menuScope,
  parseHosts,
  scopeForHost,
  SCOPE_HOME,
} from './product-scope';

describe('product scope (FKC-03)', () => {
  it('opens the FaturaKes view only on listed hosts, ignoring port and case', () => {
    expect(scopeForHost('faturakes.pazarvision.com.tr')).toBe('faturakes');
    expect(scopeForHost('FaturaKes.PazarVision.com.tr:443')).toBe('faturakes');
    expect(scopeForHost('pazarvision.com.tr')).toBe('pazarvision');
    expect(scopeForHost('evil-faturakes.pazarvision.com.tr')).toBe('pazarvision');
    expect(scopeForHost('localhost:3000')).toBe('pazarvision');
    expect(scopeForHost(null)).toBe('pazarvision');
  });

  it('reads extra hosts from FATURAKES_HOSTS, falling back to the default', () => {
    const hosts = parseHosts(' faturakes.localhost:3000 , Fk.staging.example ');
    expect(hosts).toEqual(['faturakes.localhost', 'fk.staging.example']);
    expect(scopeForHost('faturakes.localhost:3000', hosts)).toBe('faturakes');
    expect(parseHosts('')).toEqual(['faturakes.pazarvision.com.tr']);
    expect(parseHosts(undefined)).toEqual(['faturakes.pazarvision.com.tr']);
    expect(parseHosts('[::1]:3000')).toEqual(['[::1]']);
  });

  it('keeps FaturaKes pages and sends the rest home', () => {
    for (const p of ['/e-invoices', '/e-invoices/x', '/companies/1/e-invoice', '/users', '/plan', '/profile', '/support-access']) {
      expect(isPageInScope('faturakes', p)).toBe(true);
    }
    for (const p of ['/dashboard', '/products', '/orders/1', '/stock', '/e-invoicesx']) {
      expect(isPageInScope('faturakes', p)).toBe(false);
    }
    expect(isPageInScope('pazarvision', '/products')).toBe(true);
    expect(SCOPE_HOME.faturakes).toBe('/e-invoices');
  });

  it('narrows the menu to FaturaKes for a FaturaKes-only account', () => {
    const fk = { plan: 'fk-trial' };
    expect(menuScope('pazarvision', { pazarvision: false, faturakes: fk })).toBe('faturakes');
    expect(menuScope('pazarvision', { pazarvision: true, faturakes: fk })).toBe('pazarvision');
    expect(menuScope('pazarvision', undefined)).toBe('pazarvision');
    expect(menuScope('faturakes', { pazarvision: true, faturakes: null })).toBe('faturakes');
  });
});
