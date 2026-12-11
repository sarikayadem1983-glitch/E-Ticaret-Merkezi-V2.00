import { describe, expect, it } from 'vitest';
import { buildCspHeader, generateCspNonce } from './csp';

describe('CSP nonce helper (INF-16)', () => {
  it('generates unique 128-bit base64 nonces', () => {
    const a = generateCspNonce();
    const b = generateCspNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(b).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it('builds strict production CSP without unsafe-inline or unsafe-eval in script-src', () => {
    const header = buildCspHeader({
      nonce: 'abc123==',
      isDev: false,
      storageEndpoint: 'https://cdn.pazarvision.com.tr/bucket',
    });
    const scriptDirective = header
      .split('; ')
      .find((d) => d.startsWith('script-src '));
    expect(scriptDirective).toBe("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
    expect(scriptDirective).not.toContain('unsafe-inline');
    expect(scriptDirective).not.toContain('unsafe-eval');
    expect(header).toContain("img-src 'self' data: blob: https://cdn.pazarvision.com.tr");
    expect(header).toContain('upgrade-insecure-requests');
    expect(header).toContain("frame-ancestors 'none'");
  });

  it('allows unsafe-eval and websockets only in dev mode and ignores invalid storage URLs', () => {
    const header = buildCspHeader({
      nonce: 'devNonce==',
      isDev: true,
      storageEndpoint: 'javascript:alert(1)',
    });
    expect(header).toContain("script-src 'self' 'nonce-devNonce==' 'strict-dynamic' 'unsafe-eval'");
    expect(header).toContain("connect-src 'self' ws: wss:");
    expect(header).toContain("img-src 'self' data: blob:;");
    expect(header).not.toContain('javascript:');
    expect(header).not.toContain('upgrade-insecure-requests');
  });
});
