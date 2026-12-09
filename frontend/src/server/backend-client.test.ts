import { afterEach, describe, expect, it, vi } from 'vitest';
import { backendFetch } from './backend-client';
import { resetServerEnvForTests } from './env';

const client = { ip: '203.0.113.7', userAgent: 'vitest' };

function captureHeaders() {
  const spy = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', spy);
  return () => (spy.mock.calls[0] as unknown as [URL, RequestInit])[1].headers as Record<string, string>;
}

describe('backendFetch forwarding headers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetServerEnvForTests();
  });

  it('reports HTTPS to the backend in production (ENFORCE_HTTPS)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SESSION_SECRET', 'Qm7vR2kZ9pW4nB8cT1yL6hD3fJ5sX0aG');
    vi.stubEnv('REDIS_URL', 'redis://:Zq8Lr4Tn2Vw6Yb9Kc3Hd@redis:6379');
    vi.stubEnv('APP_ORIGIN', 'https://app.example.com.tr');
    resetServerEnvForTests();
    const headers = captureHeaders();
    await backendFetch('health', { client });
    expect(headers()['X-Forwarded-Proto']).toBe('https');
    expect(headers()['X-Forwarded-For']).toBe('203.0.113.7');
  });

  it('does not claim HTTPS outside production', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    resetServerEnvForTests();
    const headers = captureHeaders();
    await backendFetch('health', { client });
    expect(headers()['X-Forwarded-Proto']).toBeUndefined();
  });

  it('FKC-06: sends X-TM-Product only for the FaturaKes view', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    resetServerEnvForTests();
    let headers = captureHeaders();
    await backendFetch('health', { client: { ...client, product: 'faturakes' } });
    expect(headers()['X-TM-Product']).toBe('faturakes');
    vi.unstubAllGlobals();
    headers = captureHeaders();
    await backendFetch('health', { client: { ...client, product: 'pazarvision' } });
    expect(headers()['X-TM-Product']).toBeUndefined();
    vi.unstubAllGlobals();
    headers = captureHeaders();
    await backendFetch('health', { client });
    expect(headers()['X-TM-Product']).toBeUndefined();
  });
});
