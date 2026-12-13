import { afterEach, vi } from 'vitest';
import { checkCsrf, clientContext, readJsonBody, readRawBody, relayFile } from './http';

const APP = 'http://localhost:3000';

function req(method: string, headers: Record<string, string> = {}, body?: string) {
  return new Request(`${APP}/api/bff/companies`, { method, headers, body });
}

const valid = { origin: APP, 'x-tm-csrf': '1', 'sec-fetch-site': 'same-origin' };

describe('checkCsrf', () => {
  it('accepts each configured origin and nothing else (FKC-03)', () => {
    const FK = 'https://faturakes.example';
    const both = [APP, FK];
    expect(checkCsrf(req('POST', valid), both)).toBeNull();
    expect(checkCsrf(req('POST', { ...valid, origin: FK }), both)).toBeNull();
    expect(checkCsrf(req('POST', { ...valid, origin: 'https://evil.example' }), both)?.status).toBe(403);
    expect(checkCsrf(req('POST', { ...valid, origin: FK }), APP)?.status).toBe(403);
    const { origin: _o, ...noOrigin } = valid;
    expect(checkCsrf(req('POST', noOrigin), both)?.status).toBe(403);
  });

  it('lets safe methods through', () => {
    expect(checkCsrf(req('GET'), APP)).toBeNull();
  });

  it('accepts a same-origin request with the CSRF header', () => {
    expect(checkCsrf(req('POST', valid), APP)).toBeNull();
    const { 'sec-fetch-site': _, ...noFetchMeta } = valid;
    expect(checkCsrf(req('PATCH', noFetchMeta), APP)).toBeNull();
  });

  it.each([
    ['missing Origin', { 'x-tm-csrf': '1' }],
    ['foreign Origin', { ...valid, origin: 'https://evil.example' }],
    ['look-alike Origin', { ...valid, origin: `${APP}.evil.example` }],
    ['null Origin', { ...valid, origin: 'null' }],
    ['cross-site fetch metadata', { ...valid, 'sec-fetch-site': 'cross-site' }],
    ['same-site (other subdomain)', { ...valid, 'sec-fetch-site': 'same-site' }],
    ['missing CSRF header', { origin: APP }],
  ])('rejects %s with 403', async (_name, headers) => {
    const res = checkCsrf(req('POST', headers), APP);
    expect(res?.status).toBe(403);
    expect((await res!.json()).error.code).toBe('CSRF_REJECTED');
  });

  it('protects every state-changing method', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(checkCsrf(req(method), APP)?.status).toBe(403);
    }
  });
});

describe('readJsonBody', () => {
  it('parses JSON', async () => {
    const r = await readJsonBody(req('POST', { 'content-type': 'application/json' }, '{"a":1}'));
    expect(r).toEqual({ ok: true, body: { a: 1 } });
  });

  it('rejects other content types (415), malformed JSON (400) and >64 KB (413)', async () => {
    const form = await readJsonBody(req('POST', { 'content-type': 'text/plain' }, 'a=1'));
    expect(!form.ok && form.response.status).toBe(415);
    const bad = await readJsonBody(req('POST', { 'content-type': 'application/json' }, '{'));
    expect(!bad.ok && bad.response.status).toBe(400);
    const big = await readJsonBody(
      req('POST', { 'content-type': 'application/json' }, JSON.stringify({ x: 'a'.repeat(70_000) })),
    );
    expect(!big.ok && big.response.status).toBe(413);
  });

  it('refuses by Content-Length before reading and honours a larger route limit', async () => {
    const declared = await readJsonBody(
      req('POST', { 'content-type': 'application/json', 'content-length': '999999' }, '{}'),
    );
    expect(!declared.ok && declared.response.status).toBe(413);
    const body = JSON.stringify({ x: 'a'.repeat(70_000) });
    const ok = await readJsonBody(req('POST', { 'content-type': 'application/json' }, body), 100_000);
    expect(ok.ok).toBe(true);
  });
});

describe('readRawBody (IMG-01)', () => {
  const raw = (body: BodyInit, type = 'application/octet-stream') =>
    readRawBody(
      new Request('http://localhost:3000/x', { method: 'POST', body, headers: { 'content-type': type } }),
    );

  it('returns the bytes', async () => {
    const r = await raw(new Uint8Array([1, 2, 3]));
    expect(r.ok && Array.from(r.raw)).toEqual([1, 2, 3]);
  });

  it('refuses other content types and more than 8 MB', async () => {
    const form = await raw('a=1', 'application/x-www-form-urlencoded');
    expect(!form.ok && form.response.status).toBe(415);
    const big = await raw(new Uint8Array(8 * 1024 * 1024 + 1));
    expect(!big.ok && big.response.status).toBe(413);
  });
});

describe('relayFile (SHP-02)', () => {
  const backend = (body: BodyInit, status: number, headers: Record<string, string>) =>
    new Response(body, { status, headers });

  it('passes a PDF with a rebuilt file name', async () => {
    const res = await relayFile(
      backend('%PDF-1.4', 200, {
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="../evil.html"',
      }),
      'kargo-etiketi-abc',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="kargo-etiketi-abc.pdf"');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe('%PDF-1.4');
  });

  it('passes ZPL as plain text and falls back on an unsafe name', async () => {
    const res = await relayFile(backend('^XA', 200, { 'content-type': 'text/plain; charset=utf-8' }), 'a"b');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="dosya.zpl"');
  });

  it('passes the XLSX of report and invoice exports', async () => {
    const res = await relayFile(
      backend('PK', 200, {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'faturalar-2026-12',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="faturalar-2026-12.xlsx"');
  });

  it('refuses other content types and relays errors as JSON', async () => {
    const html = await relayFile(backend('<script>', 200, { 'content-type': 'text/html' }), 'x');
    expect(html.status).toBe(502);
    const err = await relayFile(
      backend(JSON.stringify({ error: { code: 'CARGO_LABEL_NOT_FOUND' } }), 409, {
        'content-type': 'application/json',
      }),
      'x',
    );
    expect(err.status).toBe(409);
    expect(err.headers.get('content-type')).toBe('application/json');
  });
});

describe('clientContext product (FKC-06)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const at = (host: string) => new Request(`http://${host}/api/auth/password/forgot`, { headers: { host } });

  it('takes the product from the host against FATURAKES_HOSTS', () => {
    vi.stubEnv('FATURAKES_HOSTS', 'faturakes.localhost');
    expect(clientContext(at('faturakes.localhost:3000')).product).toBe('faturakes');
    expect(clientContext(at('localhost:3000')).product).toBe('pazarvision');
    expect(clientContext(at('evil.example')).product).toBe('pazarvision');
  });
});
