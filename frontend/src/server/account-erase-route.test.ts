import { POST } from '@/app/api/auth/account/erase/route';
import { backendFetch } from './backend-client';
import { redis } from './redis';
import { sessionStore } from './session';
import type { SessionData } from './session-store';

const { jar } = vi.hoisted(() => ({ jar: new Map<string, string>() }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => {
      if (value) jar.set(name, value);
      else jar.delete(name);
    },
  }),
}));

vi.mock('./backend-client', () => ({
  backendFetch: vi.fn(),
  refreshTokens: vi.fn(),
}));

const fetchMock = vi.mocked(backendFetch);
const APP = 'http://localhost:3000';
const COOKIE = 'tm_sid';
const valid = {
  origin: APP,
  'x-tm-csrf': '1',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};

const post = (body: unknown, headers: Record<string, string> = valid) =>
  new Request(`${APP}/api/auth/account/erase`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

async function signedIn(): Promise<string> {
  const data: SessionData = {
    userId: '33333333-3333-4333-8333-333333333333',
    tenantId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'access',
    accessExpiresAt: Date.now() + 600_000,
    refreshToken: 'refresh',
    createdAt: Date.now() - 60_000,
    selectedCompanyId: null,
    version: 1,
  } as SessionData;
  const sid = await (await sessionStore()).create(data);
  jar.set(COOKIE, sid);
  return sid;
}

beforeEach(() => {
  jar.clear();
  fetchMock.mockReset();
});

afterAll(() => redis().disconnect());

describe('POST /api/auth/account/erase (OPS-05)', () => {
  it('rejects a cross-site request without calling the backend', async () => {
    await signedIn();
    const res = await POST(post({ password: 'x' }, { ...valid, origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards only the password and ends the session on success', async () => {
    const sid = await signedIn();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    const res = await POST(post({ password: 'Sifre-12345', userId: 'other' }));
    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledWith(
      'auth/me/erase',
      expect.objectContaining({ method: 'POST', body: { password: 'Sifre-12345' }, accessToken: 'access' }),
    );
    expect(jar.has(COOKIE)).toBe(false);
    expect(await (await sessionStore()).get(sid)).toBeNull();
  });

  it('keeps the session when the backend refuses', async () => {
    const sid = await signedIn();
    fetchMock.mockResolvedValue(
      json(409, { error: { code: 'OWNER_CANNOT_ERASE', message: 'sahip' } }),
    );
    const res = await POST(post({ password: 'Sifre-12345' }));
    expect(res.status).toBe(409);
    expect(jar.get(COOKIE)).toBe(sid);
    expect(await (await sessionStore()).get(sid)).not.toBeNull();
  });

  it('answers 401 without a session', async () => {
    const res = await POST(post({ password: 'x' }));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
