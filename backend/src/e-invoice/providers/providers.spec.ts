/**
 * EFT-01 adapter testleri: ağ yok, sahte `fetch` ile e-Faturam sözleşmesi; gerçek fatura kesilmez.
 * Payload beklentileri FaturaKes `test/efaturam-prefix.test.js` ile uyumludur.
 */
import { computeInvoiceLines } from '../engine/invoice-calc.js';
import { failIssue, beginIssue } from '../engine/issuance-state.js';
import { ProviderError, type IssueRequest, type ProviderCredentials } from './e-invoice-provider.js';
import { FakeEInvoiceProvider } from './fake.provider.js';
import {
  buildEfaturamPayload,
  EFATURAM_HOSTS,
  kurus,
  normPrefix,
  TrendyolEfaturamProvider,
  type FetchFn,
} from './trendyol-efaturam.provider.js';

const creds: ProviderCredentials = { email: 'test@example.com', password: 'x', mode: 'test' };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: object) => `h.${b64(claims)}.s`;
const TOKEN = jwt({ sub: '77', privs: { '501': ['x'] }, exp: 4_102_444_800 });

function request(over: Partial<IssueRequest> = {}): IssueRequest {
  const calc = computeInvoiceLines({ lines: [{ name: 'Ürün', quantity: 1, unitPriceGross: '120.00', vatRate: 20 }] });
  return {
    localReference: 'FK-1',
    uuid: '11111111-2222-3333-4444-555555555555',
    date: '2026-12-07',
    profile: 'EARSIVFATURA',
    customer: { name: 'Ali Veli', taxId: '11111111111', city: 'İstanbul', address: 'Adres' },
    lines: calc.lines,
    note: 'Trendyol Sipariş No: TY-1',
    orderNumber: 'TY-1',
    marketplace: 'trendyol',
    marketplaceName: 'Trendyol',
    ...over,
  };
}

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;
function mockFetch(routes: Record<string, Route>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: FetchFn = (url, init) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return Promise.resolve(new Response('nf', { status: 404 }));
    return Promise.resolve(routes[key](url, init));
  };
  return { fn, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const signin = () => json(77, 200, { 'access-token': TOKEN });

describe('e-Faturam payload (FaturaKes efaturam-prefix.test.js)', () => {
  const s = { companyId: 1, userId: 2 };

  it('e-Arşiv isteği WEB kaynağı, ARS öneki ve ETTN içerir; tutarlar kuruş', () => {
    const p = buildEfaturamPayload(request(), s, { kind: 'earsiv', creds: {} }) as Record<string, any>;
    expect(p.source).toBe('WEB');
    expect(p.autoInvoiceId).toBe(true);
    expect(p.prefix).toBe('ARS');
    expect(p.invoiceInfo).toMatchObject({ invoiceType: 'EARSIVFATURA', invoiceUuid: request().uuid });
    expect(p.invoiceTotal).toMatchObject({ taxExclusiveAmount: 10000, payableAmount: 12000 });
    expect(p.recipientInfo).toMatchObject({ name: 'Ali', surname: 'Veli', taxId: '11111111111' });
    expect(p.paymentInfo.purchaseUrl).toBe('https://www.trendyol.com');
    expect(p.deliveryInfo.carrierTaxId).toBe('9860008925');
  });

  it('e-Fatura isteği ayardaki öneki ve alias kullanır; ödeme bilgisi yok', () => {
    const p = buildEfaturamPayload(request({ profile: 'TICARIFATURA' }), s, {
      kind: 'efatura',
      alias: 'urn:mail:defaultpk@x',
      creds: { prefixEfatura: 'abc' },
    }) as Record<string, any>;
    expect(p.prefix).toBe('ABC');
    expect(p.targetAlias).toBe('urn:mail:defaultpk@x');
    expect(p.invoiceInfo.invoiceType).toBe('TICARIFATURA');
    expect(p.paymentInfo).toBeUndefined();
  });

  it('kurumsal alıcı unvan + vergi dairesi ile gider', () => {
    const p = buildEfaturamPayload(request({ customer: { name: 'ACME A.Ş.', taxId: '1234567890', taxOffice: 'Kadıköy' } }), s, {
      kind: 'efatura',
      alias: 'a',
      creds: {},
    }) as Record<string, any>;
    expect(p.recipientInfo).toMatchObject({ name: 'ACME A.Ş.', taxOffice: 'Kadıköy' });
    expect(p.recipientInfo.surname).toBeUndefined();
  });

  it('geçersiz önek varsayılana döner; kuruş çevrimi Decimal', () => {
    expect(normPrefix('AB', 'ARS')).toBe('ARS');
    expect(normPrefix('ABCD', 'EFT')).toBe('EFT');
    expect(kurus('1082.50')).toBe(108250);
    expect(kurus('0.29')).toBe(29);
    expect(kurus('abc')).toBe(0);
  });
});

describe('TrendyolEfaturamProvider (mock fetch)', () => {
  it('canlı mod bayraksız reddedilir; ağa çıkılmaz', async () => {
    const m = mockFetch({});
    const p = new TrendyolEfaturamProvider({ fetch: m.fn });
    await expect(p.issue({ ...creds, mode: 'live' }, request())).rejects.toMatchObject({ phase: 'prepare' });
    expect(m.calls).toHaveLength(0);
  });

  it('test modu stage host kullanır; giriş JWT\'den firma/kullanıcı alır; e-Arşiv keser', async () => {
    const m = mockFetch({
      '/api/auth/signin': signin,
      '/api/invoice/taxpayers/': () => new Response('', { status: 404 }),
      '/api/invoice/documents/earchive': () => json({ invoiceId: 'ARS2026000000001', invoiceUuid: request().uuid, status: 'QUEUED' }),
    });
    const p = new TrendyolEfaturamProvider({ fetch: m.fn });
    const r = await p.issue(creds, request({ customer: { name: 'Ali Veli', taxId: '12345678901', city: 'İstanbul', address: 'A' } }));
    expect(r).toMatchObject({ kind: 'earsiv', providerInvoiceId: 'ARS2026000000001', prefix: 'ARS', mode: 'test' });
    expect(m.calls.every((c) => c.url.startsWith(EFATURAM_HOSTS.test))).toBe(true);
    const sent = JSON.parse(m.calls.at(-1)!.init.body as string);
    expect(sent).toMatchObject({ companyId: 501, userId: 77 });
    expect((m.calls.at(-1)!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('mükellef alıcıya e-Fatura (PK alias seçilir)', async () => {
    const m = mockFetch({
      '/api/auth/signin': signin,
      '/api/invoice/taxpayers/': () =>
        json([
          { alias: 'urn:gb', postBoxType: 'GB', aliasType: 'INVOICE' },
          { alias: 'urn:pk', postBoxType: 'PK', aliasType: 'INVOICE' },
        ]),
      '/outgoing-einvoice': () => json({ invoiceId: 'EFT1' }),
    });
    const r = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(
      creds,
      request({ customer: { name: 'ACME', taxId: '1234567890', city: 'X', address: 'Y' } }),
    );
    expect(r).toMatchObject({ kind: 'efatura', alias: 'urn:pk', providerInvoiceId: 'EFT1' });
    expect(JSON.parse(m.calls.at(-1)!.init.body as string).targetAlias).toBe('urn:pk');
  });

  it('oturum önbelleklenir (ikinci çağrıda yeniden giriş yok)', async () => {
    const m = mockFetch({ '/api/auth/signin': signin, '/permanent-url': () => new Response('"https://x.example/a.pdf"', { status: 200 }) });
    const p = new TrendyolEfaturamProvider({ fetch: m.fn });
    expect(await p.permanentUrl(creds, 'earsiv', 'u')).toBe('https://x.example/a.pdf');
    await p.permanentUrl(creds, 'earsiv', 'u');
    expect(m.calls.filter((c) => c.url.includes('signin'))).toHaveLength(1);
  });

  it('farklı parola önbellekteki oturumu kullanamaz (yeniden giriş)', async () => {
    const m = mockFetch({ '/api/auth/signin': signin, '/permanent-url': () => new Response('"https://x.example/a.pdf"') });
    const p = new TrendyolEfaturamProvider({ fetch: m.fn });
    await p.permanentUrl(creds, 'earsiv', 'u');
    await p.permanentUrl({ ...creds, password: 'baska' }, 'earsiv', 'u');
    expect(m.calls.filter((c) => c.url.includes('signin'))).toHaveLength(2);
  });

  it('hata listesinde null öğe 4xx sınıfını bozmaz', async () => {
    const m = mockFetch({ '/api/auth/signin': signin, '/api/invoice/documents/earchive': () => json({ errors: [null, { message: 'x' }] }, 422) });
    const err = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(creds, request()).catch((e) => e);
    expect(err.httpStatus).toBe(422);
  });

  it('giriş 401 → hazırlık hatası (kesin başarısız, belge gönderilmedi)', async () => {
    const m = mockFetch({ '/api/auth/signin': () => json({ title: 'x' }, 401) });
    const err = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(creds, request()).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.phase).toBe('prepare');
    expect(failIssue(beginIssue({ status: 'draft' }), err).state).toBe('failed');
  });

  it('gönderimde 400 → kesin ret; ayrıntı mesaja eklenir', async () => {
    const m = mockFetch({
      '/api/auth/signin': signin,
      '/api/invoice/documents/earchive': () => json({ detail: 'geçersiz', violations: [{ field: 'prefix', message: 'kullanımda' }] }, 400),
    });
    const err = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(creds, request()).catch((e) => e);
    expect(err.httpStatus).toBe(400);
    expect(err.phase).toBe('send');
    expect(err.message).toContain('prefix: kullanımda');
    expect(failIssue(beginIssue({ status: 'draft' }), err).state).toBe('failed');
  });

  it('gönderimde 503 / ağ kopması → sonuç belirsiz', async () => {
    const m = mockFetch({ '/api/auth/signin': signin, '/api/invoice/documents/earchive': () => json({}, 503) });
    const e1 = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(creds, request()).catch((e) => e);
    expect(failIssue(beginIssue({ status: 'draft' }), e1).state).toBe('unknown');

    let n = 0;
    const flaky: FetchFn = (url) => {
      n += 1;
      if (url.includes('signin')) return Promise.resolve(signin());
      return Promise.reject(new Error('socket hang up'));
    };
    const e2 = await new TrendyolEfaturamProvider({ fetch: flaky }).issue(creds, request()).catch((e) => e);
    expect(n).toBe(2);
    expect(e2.phase).toBe('send');
    expect(failIssue(beginIssue({ status: 'draft' }), e2).state).toBe('unknown');
  });

  it('403 IP kısıtı anlaşılır mesaj verir', async () => {
    const m = mockFetch({ '/api/auth/signin': () => new Response('', { status: 403 }) });
    await expect(new TrendyolEfaturamProvider({ fetch: m.fn }).checkConnection(creds)).rejects.toThrow(/IP adresi/);
  });

  it('eksik kimlik bilgisi ağa çıkmadan reddedilir', async () => {
    const m = mockFetch({});
    await expect(new TrendyolEfaturamProvider({ fetch: m.fn }).checkConnection({ ...creds, password: '' })).rejects.toThrow(/eksik/);
    expect(m.calls).toHaveLength(0);
  });

  it('kalıcı link https değilse reddedilir', async () => {
    const m = mockFetch({ '/api/auth/signin': signin, '/permanent-url': () => new Response('http://x/a.pdf') });
    await expect(new TrendyolEfaturamProvider({ fetch: m.fn }).permanentUrl(creds, 'efatura', 'u')).rejects.toThrow(/link/);
  });

  it('EFT-03: IADE faturası invoiceTypeCode=IADE (e-Fatura için TEMELFATURA) gönderir', async () => {
    const m = mockFetch({
      '/api/auth/signin': signin,
      '/api/invoice/documents/earchive': () => json({ invoiceId: 'ARS-IADE-1', invoiceUuid: 'u-iade' }),
    });
    const res = await new TrendyolEfaturamProvider({ fetch: m.fn }).issue(
      creds,
      request({ invoiceType: 'IADE' }),
    );
    expect(res.providerInvoiceId).toBe('ARS-IADE-1');
    const call = m.calls.find((c) => c.url.includes('/earchive'));
    const body = JSON.parse(String(call?.init.body)) as {
      invoiceInfo: { invoiceTypeCode: string };
    };
    expect(body.invoiceInfo.invoiceTypeCode).toBe('IADE');
  });

  it('EFT-03: cancel canlı modda allowLive=false iken ağa çıkmadan reddeder, test modunda iptal eder', async () => {
    const m = mockFetch({
      '/api/auth/signin': signin,
      '/api/invoice/documents/earchive/cancel': () => json({ ok: true }),
    });
    const prov = new TrendyolEfaturamProvider({ fetch: m.fn });
    const err = await prov
      .cancel({ ...creds, mode: 'live' }, { kind: 'earsiv', uuid: 'u1', providerInvoiceId: 'A1', reason: 'İptal' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.phase).toBe('prepare');
    expect(m.calls).toHaveLength(0);

    const ok = await prov.cancel(creds, { kind: 'earsiv', uuid: 'u1', providerInvoiceId: 'A1', reason: 'İptal' });
    expect(ok).toEqual({ cancelled: true });
    expect(m.calls.some((c) => c.url.includes('/earchive/cancel'))).toBe(true);
  });

  it('EFT-03: e-Fatura iptali hiçbir modda ağa çıkmaz (alıcı onayı gerekir)', async () => {
    const m = mockFetch({ '/api/auth/signin': signin });
    const prov = new TrendyolEfaturamProvider({ fetch: m.fn });
    const err = await prov
      .cancel(creds, { kind: 'efatura', uuid: 'u2', providerInvoiceId: 'E1', reason: 'İptal' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.phase).toBe('prepare');
    expect(m.calls).toHaveLength(0);
  });
});

describe('FakeEInvoiceProvider', () => {
  it('mükellef listesine göre tür seçer, hata senaryosu bir kez uygulanır', async () => {
    const f = new FakeEInvoiceProvider({ '1234567890': 'urn:pk' });
    expect((await f.issue(creds, request({ customer: { taxId: '1234567890' } }))).kind).toBe('efatura');
    expect((await f.issue(creds, request())).kind).toBe('earsiv');
    f.failNext = new ProviderError('down', 503);
    await expect(f.issue(creds, request())).rejects.toThrow('down');
    expect((await f.issue(creds, request())).providerInvoiceId).toBe('FAKE0000000000003');
    expect(f.issued).toHaveLength(3);
  });
});
