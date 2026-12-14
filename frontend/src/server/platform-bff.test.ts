import { GET, POST } from '@/app/api/platform/[...path]/route';
import { backendFetch } from './backend-client';

vi.mock('./backend-client', () => ({ backendFetch: vi.fn() }));

const fetchMock = vi.mocked(backendFetch);
const APP = 'http://localhost:3000';
const TOKEN = 'aaa.bbb.ccc';
const ID = '11111111-1111-4111-8111-111111111111';

const headers = {
  origin: APP,
  'x-tm-csrf': '1',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};
const ctx = (path: string) => ({ params: Promise.resolve({ path: path.split('/') }) });
const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  POST(
    new Request(`${APP}/api/platform/${path}`, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    }),
    ctx(path),
  );
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('platform operator BFF (OPS-04)', () => {
  beforeEach(() => fetchMock.mockReset());

  it('keeps the token in a strict http-only cookie, never in the answer', async () => {
    fetchMock.mockResolvedValue(json(200, { data: { accessToken: TOKEN, expiresIn: 900 } }));
    const res = await post('login', { email: 'a@b.c', password: 'p', code: '123456' });
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toContain(`tm_platform=${TOKEN}`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Max-Age=900');
    expect(await res.text()).not.toContain(TOKEN);
  });

  it('forwards only listed routes, with the platform cookie', async () => {
    fetchMock.mockResolvedValue(json(200, { data: { ok: true } }));
    const cookie = { cookie: `tm_sid=store-session; tm_platform=${TOKEN}` };
    expect((await post(`stores/${ID}/suspend`, { reason: 'x', code: '1' }, cookie)).status).toBe(
      200,
    );
    expect(fetchMock.mock.calls[0][0]).toBe(`platform/stores/${ID}/suspend`);
    expect(fetchMock.mock.calls[0][1].accessToken).toBe(TOKEN);

    for (const bad of ['auth/me', `stores/${ID}/delete`, 'stores/x/suspend']) {
      expect((await post(bad, {}, cookie)).status).toBe(404);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('forwards only the fixed support views, and reads only', async () => {
    fetchMock.mockImplementation(async () => json(200, { data: [] }));
    const cookie = { cookie: `tm_platform=${TOKEN}` };
    const get = (path: string) =>
      GET(new Request(`${APP}/api/platform/${path}?page=2`, { headers: cookie }), ctx(path));
    expect((await get('support')).status).toBe(200);
    expect((await get(`support/${ID}/orders`)).status).toBe(200);
    expect(fetchMock.mock.calls[1][0]).toBe(`platform/support/${ID}/orders`);
    expect(String(fetchMock.mock.calls[1][1].search)).toBe('page=2');
    expect((await get(`support/${ID}/credentials`)).status).toBe(404);
    expect((await post(`support/${ID}/orders`, {}, cookie)).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks for a sign-in without its cookie, even with a store session', async () => {
    const res = await GET(
      new Request(`${APP}/api/platform/stores`, { headers: { cookie: 'tm_sid=abc' } }),
      ctx('stores'),
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses cross-site requests and clears the cookie on sign-out', async () => {
    const res = await post('login', {}, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(json(200, { data: { ok: true } }));
    const out = await post('logout', {}, { cookie: `tm_platform=${TOKEN}` });
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});
