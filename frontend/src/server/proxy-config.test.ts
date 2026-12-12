import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage } from 'node:http';
import proxyaddr from 'proxy-addr';
import { describe, expect, it } from 'vitest';
import {
  parseAllowedRedirectHosts,
  parseTrustedProxies,
  resolveClientMeta,
  resolveSafeHttpsRedirect,
} from '../../proxy-config.mjs';

function mockReq(
  remoteAddress: string,
  headers: Record<string, string> = {},
  encrypted = false,
): IncomingMessage {
  return {
    socket: { remoteAddress, encrypted },
    headers,
  } as unknown as IncomingMessage;
}

describe('INF-17 BFF proxy-config & HTTPS redirect hardening', () => {
  it('refuses unsafe BFF_TRUST_PROXY values (true, hop counts, invalid CIDR)', () => {
    expect(() => parseTrustedProxies('true')).toThrow(/güvenli değil/);
    expect(() => parseTrustedProxies('1')).toThrow(/güvenli değil/);
    expect(() => parseTrustedProxies('loopback, 2')).toThrow(/güvenli değil/);
    expect(() => parseTrustedProxies('not-an-ip')).toThrow(/geçersiz/);
  });

  it('requires explicit BFF_TRUST_PROXY in production (fail-closed)', () => {
    expect(parseTrustedProxies('', { production: false })).toEqual([]);
    expect(parseTrustedProxies('false', { production: false })).toEqual([]);
    expect(() => parseTrustedProxies('', { production: true })).toThrow(
      /zorunludur/,
    );
    expect(() => parseTrustedProxies('false', { production: true })).toThrow(
      /zorunludur/,
    );
    expect(parseTrustedProxies('uniquelocal', { production: true })).toEqual([
      'uniquelocal',
    ]);
  });

  it('honours X-Forwarded-For and X-Forwarded-Proto only from trusted proxies', () => {
    const trust = proxyaddr.compile(parseTrustedProxies('uniquelocal'));

    // Trusted container proxy (RFC1918 private network) -> real client IP & https
    const trusted = resolveClientMeta(
      mockReq('172.18.0.5', {
        'x-forwarded-for': '203.0.113.42',
        'x-forwarded-proto': 'https',
      }),
      trust,
    );
    expect(trusted).toEqual({
      clientIp: '203.0.113.42',
      fromTrustedProxy: true,
      proto: 'https',
    });

    // Untrusted public peer attempting to spoof X-Forwarded-For / X-Forwarded-Proto
    const spoofed = resolveClientMeta(
      mockReq('198.51.100.77', {
        'x-forwarded-for': '127.0.0.1',
        'x-forwarded-proto': 'https',
      }),
      trust,
    );
    expect(spoofed).toEqual({
      clientIp: '198.51.100.77',
      fromTrustedProxy: false,
      proto: 'http',
    });
  });

  it('prevents Host-header and protocol-relative open redirects on HTTP->HTTPS', () => {
    const allowed = parseAllowedRedirectHosts({
      APP_ORIGIN: 'https://app.pazarvision.com.tr',
      APP_EXTRA_ORIGINS: 'https://faturakes.pazarvision.com.tr',
    });

    expect(
      resolveSafeHttpsRedirect('app.pazarvision.com.tr', '/orders?page=2', allowed),
    ).toBe('https://app.pazarvision.com.tr/orders?page=2');

    expect(
      resolveSafeHttpsRedirect('FATURAKES.PAZARVISION.COM.TR', '/login', allowed),
    ).toBe('https://faturakes.pazarvision.com.tr/login');

    // Attacker Host header must never produce a redirect
    expect(resolveSafeHttpsRedirect('evil.example', '/login', allowed)).toBeNull();
    expect(resolveSafeHttpsRedirect('', '/login', allowed)).toBeNull();

    // Protocol-relative & CRLF paths are normalized to /
    expect(
      resolveSafeHttpsRedirect('app.pazarvision.com.tr', '//evil.example/x', allowed),
    ).toBe('https://app.pazarvision.com.tr/');
    expect(
      resolveSafeHttpsRedirect('app.pazarvision.com.tr', '/ok\r\nX-Inject: 1', allowed),
    ).toBe('https://app.pazarvision.com.tr/');
  });
});

describe('INF-17 production network & TLS deployment audit', () => {
  const repoRoot = resolve(import.meta.dirname, '../../..');

  it('publishes ports only on caddy and isolates data/session networks in docker-compose.prod.yml', () => {
    const compose = readFileSync(
      resolve(repoRoot, 'deploy/docker-compose.prod.yml'),
      'utf8',
    );
    // Exactly one `ports:` block in the whole prod compose file (belongs to caddy)
    const portsMatches = compose.match(/^\s{4}ports:/gm) ?? [];
    expect(portsMatches).toHaveLength(1);
    expect(compose).toMatch(/caddy:[\s\S]*?ports:/);
    // Backend must not publish ports to host
    const backendBlock = compose.split(/^\s{2}backend:/m)[1]?.split(/^\s{2}frontend:/m)[0] ?? '';
    expect(backendBlock).not.toMatch(/ports:/);
    // Internal networks for data and session
    expect(compose).toMatch(/data:\s*\r?\n\s*internal:\s*true/);
    expect(compose).toMatch(/session:\s*\r?\n\s*internal:\s*true/);
  });

  it('never exposes backend directly in Caddyfile and sets proxy/HTTPS defaults in app.env.example', () => {
    const caddy = readFileSync(resolve(repoRoot, 'deploy/Caddyfile'), 'utf8');
    expect(caddy).not.toMatch(/reverse_proxy\s+backend/);
    expect(caddy).toMatch(/reverse_proxy\s+frontend:3000/);
    expect(caddy).toMatch(/Strict-Transport-Security/);

    const appEnv = readFileSync(
      resolve(repoRoot, 'deploy/app.env.example'),
      'utf8',
    );
    expect(appEnv).toMatch(/^TRUST_PROXY=uniquelocal$/m);
    expect(appEnv).toMatch(/^BFF_TRUST_PROXY=uniquelocal$/m);
    expect(appEnv).toMatch(/^ENFORCE_HTTPS=true$/m);
  });
});
