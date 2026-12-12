import { NextRequest } from 'next/server';
import { proxy } from './proxy';

const TOKEN = 'a'.repeat(43);

function visit(path: string, cookie?: string, host = 'localhost:3000') {
  const req = new NextRequest(`http://${host}${path}`, {
    headers: cookie ? { cookie } : {},
  });
  return proxy(req);
}

describe('proxy', () => {
  it('opens an invitation link without a session', () => {
    const res = visit(`/invite/${TOKEN}`);
    expect(res.headers.get('location')).toBeNull();
  });

  it('sends other pages to sign-in without a session', () => {
    const res = visit('/users');
    expect(res.headers.get('location')).toBe('http://localhost:3000/login?next=%2Fusers');
  });

  it('never puts an invitation token into a redirect', () => {
    for (const path of [`/invite/${TOKEN}`, `/invite/${TOKEN}/x`]) {
      expect(visit(path).headers.get('location') ?? '').not.toContain(TOKEN);
    }
  });

  it('opens recovery pages and token links without a session (USR-19)', () => {
    for (const path of [
      '/aydinlatma-metni',
      '/forgot-password',
      `/reset-password/${TOKEN}`,
      `/verify-email/${TOKEN}`,
    ]) {
      const res = visit(path);
      expect(res.headers.get('location')).toBeNull();
    }
  });

  describe('host scope (FKC-03)', () => {
    const SID = 'tm_sid=x';
    const FK = 'faturakes.pazarvision.com.tr';
    const HOME = 'http://faturakes.pazarvision.com.tr/e-invoices';

    it('opens each host on its own home page', () => {
      expect(visit('/', SID).headers.get('location')).toBe('http://localhost:3000/dashboard');
      expect(visit('/', SID, FK).headers.get('location')).toBe(HOME);
    });

    it('sends PazarVision pages on the FaturaKes host to e-invoices', () => {
      for (const p of ['/dashboard', '/products', '/orders/1']) {
        expect(visit(p, SID, FK).headers.get('location')).toBe(HOME);
      }
      for (const p of [
        '/e-invoices',
        '/companies/1/e-invoice',
        '/users',
        '/plan',
        '/profile',
        '/login',
      ]) {
        expect(visit(p, SID, FK).headers.get('location')).toBeNull();
      }
    });

    it('leaves every page open on the PazarVision host', () => {
      expect(visit('/products', SID).headers.get('location')).toBeNull();
    });
  });

  describe('nonce-based CSP (INF-16)', () => {
    it('attaches a fresh nonce-based CSP without script unsafe-inline on every response', () => {
      const r1 = visit('/login');
      const r2 = visit('/login');
      const csp1 = r1.headers.get('content-security-policy') ?? '';
      const csp2 = r2.headers.get('content-security-policy') ?? '';
      const script1 = csp1.split('; ').find((d) => d.startsWith('script-src ')) ?? '';
      const script2 = csp2.split('; ').find((d) => d.startsWith('script-src ')) ?? '';
      expect(script1).toContain("'nonce-");
      expect(script1).toContain("'strict-dynamic'");
      expect(script1).not.toContain('unsafe-inline');
      expect(script1).not.toBe(script2);
      expect(r1.headers.get('x-nonce')).toBeNull();
    });
  });
});
