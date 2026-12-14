import 'server-only';
import { backendFetch } from './backend-client';
import { serverEnv } from './env';
import { checkCsrf, clientContext, errorResponse, readJsonBody, relay } from './http';

/**
 * OPS-04: the platform operator's own path to the backend, apart from the store
 * session: another cookie (SameSite=Strict, 15 minutes, no refresh), another
 * route, and only the listed endpoints. The token never reaches page scripts.
 */
export function platformCookieName(): string {
  return serverEnv().production ? '__Host-tm_platform' : 'tm_platform';
}

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ROUTES: { method: 'GET' | 'POST'; path: RegExp }[] = [
  { method: 'GET', path: /^stores$/ },
  // Support access: ask, list, and fixed read-only views.
  { method: 'GET', path: /^support$/ },
  { method: 'POST', path: /^support$/ },
  {
    method: 'GET',
    path: new RegExp(
      `^support/${ID}/(overview|companies|users|products|orders|sync-jobs|channels|audit)$`,
    ),
  },
  { method: 'POST', path: /^stores\/portals$/ },
  { method: 'POST', path: new RegExp(`^stores/${ID}/(suspend|resume)$`) },
];

const NO_STORE = { 'Cache-Control': 'no-store' };

function cookie(value: string, maxAge: number): string {
  const secure = serverEnv().production ? '; Secure' : '';
  return `${platformCookieName()}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readToken(req: Request): string | null {
  const prefix = `${platformCookieName()}=`;
  const part = (req.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix));
  const value = part?.slice(prefix.length) ?? '';
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) ? value : null;
}

async function login(req: Request): Promise<Response> {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { email, password, code } = (parsed.body ?? {}) as Record<string, unknown>;
  const res = await backendFetch('platform/auth/login', {
    method: 'POST',
    body: { email, password, code },
    client: clientContext(req),
  });
  if (!res.ok) return relay(res);
  const { data } = (await res.json()) as { data: { accessToken: string; expiresIn: number } };
  return Response.json(
    { data: { ok: true } },
    { headers: { ...NO_STORE, 'Set-Cookie': cookie(data.accessToken, data.expiresIn) } },
  );
}

export async function platformRequest(req: Request, path: string): Promise<Response> {
  const csrf = checkCsrf(req);
  if (csrf) return csrf;
  if (req.method === 'POST' && path === 'login') return login(req);

  const token = readToken(req);
  if (req.method === 'POST' && path === 'logout') {
    if (token) {
      await backendFetch('platform/auth/logout', {
        method: 'POST',
        accessToken: token,
        client: clientContext(req),
      }).catch(() => undefined);
    }
    return Response.json(
      { data: { ok: true } },
      { headers: { ...NO_STORE, 'Set-Cookie': cookie('', 0) } },
    );
  }

  if (!ROUTES.some((r) => r.method === req.method && r.path.test(path))) {
    return errorResponse(404, 'NOT_FOUND', 'Bulunamadı');
  }
  if (!token) return errorResponse(401, 'PLATFORM_SESSION_INVALID', 'Oturum açın');

  let body: unknown;
  if (req.method === 'POST') {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    body = parsed.body;
  }
  const incoming = new URL(req.url).searchParams;
  const search = new URLSearchParams();
  for (const key of ['search', 'page']) {
    const value = incoming.get(key);
    if (value !== null) search.set(key, value);
  }
  const res = await backendFetch(`platform/${path}`, {
    method: req.method,
    body,
    accessToken: token,
    client: clientContext(req),
    search,
    // Suspending also e-mails the owners, which can outlast the short timeout.
    slow: req.method === 'POST',
  });
  return relay(res);
}
