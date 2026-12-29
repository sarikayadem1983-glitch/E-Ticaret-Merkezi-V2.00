import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { N11Adapter } from '../channels/n11.adapter.js';

const c = { appKey: 'key<&>1', appSecret: 'sec"ret' };
let adapter: N11Adapter;
let status = 200;
let reply = '';
let seen: {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: string;
}[] = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    seen.push({
      method: req.method!,
      url: req.url!,
      headers: req.headers,
      body,
    });
    res.writeHead(status).end(reply);
  });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  vi.stubEnv('N11_API_BASE', 'http://127.0.0.1:' + a.port);
  adapter = new N11Adapter();
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  status = 200;
  reply = '';
  seen = [];
});

const soap = (name: string, inner: string) =>
  `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Header/><SOAP-ENV:Body><ns3:${name} xmlns:ns3="http://www.n11.com/ws/schemas">${inner}</ns3:${name}></SOAP-ENV:Body></SOAP-ENV:Envelope>`;
const ok = '<result><status>success</status></result>';
const fail = (code = 'X') =>
  `<result><status>failure</status><errorCode>${code}</errorCode><errorMessage>gizli metin</errorMessage></result>`;

describe('approveLines', () => {
  it('sends Picking and splits accepted and refused lines', async () => {
    reply = JSON.stringify({
      content: [
        { lineId: 426659152, status: 'SUCCESS', reasons: 'Başarıyla tamamlandı.' },
        { lineId: 426659151, status: 'FAIL', reasons: 'x' },
      ],
    });
    expect(
      await adapter.approveLines(c, ['426659152', '426659151']),
    ).toEqual({ approved: ['426659152'], refused: ['426659151'] });
    expect(seen[0]).toMatchObject({ method: 'PUT', url: '/rest/order/v1/update' });
    expect(JSON.parse(seen[0].body)).toEqual({
      lines: [{ lineId: 426659152 }, { lineId: 426659151 }],
      status: 'Picking',
    });
  });

  it('treats a line without an answer as an unknown result', async () => {
    reply = JSON.stringify({ content: [{ lineId: 1, status: 'SUCCESS' }] });
    await expect(adapter.approveLines(c, ['1', '2'])).rejects.toMatchObject({
      kind: 'transient',
    });
    reply = 'not json';
    await expect(adapter.approveLines(c, ['1'])).rejects.toMatchObject({
      kind: 'transient',
    });
  });

  it('refuses bad ids before any request', async () => {
    for (const bad of [[], ['x'], ['1'.repeat(16)]])
      await expect(adapter.approveLines(c, bad)).rejects.toMatchObject({
        kind: 'permanent',
      });
    expect(seen).toHaveLength(0);
  });
});

describe('getPackage', () => {
  it('returns only the exact package', async () => {
    reply = JSON.stringify({ content: [] });
    expect(
      await adapter.getPackage(c, { orderNumber: '203', packageId: '112' }),
    ).toBeNull();
    const q = new URL(seen[0].url, 'http://x').searchParams;
    expect(q.get('orderNumber')).toBe('203');
    expect(q.get('packageIds')).toBe('112');
    expect(q.has('startDate')).toBe(false);
  });
});

describe('cancelLine', () => {
  it('sends the documented element order with escaped credentials', async () => {
    reply = soap('ClaimCancelPartialResponse', ok);
    await adapter.cancelLine(c, { lineId: '1234567', quantity: 1, reasonId: 61 });
    const { method, url, headers, body } = seen[0];
    expect(method).toBe('POST');
    expect(url).toBe('/ws/claimCancelService/');
    expect(String(headers['content-type'])).toContain('text/xml');
    expect(body).toContain('<appKey>key&lt;&amp;&gt;1</appKey>');
    expect(body).toMatch(
      /<sch:ClaimCancelPartialRequest>\s*<auth>[\s\S]*<\/auth>\s*<orderItemId>1234567<\/orderItemId>\s*<cancelQuantity>1<\/cancelQuantity>\s*<cancelReasonTypeId>61<\/cancelReasonTypeId>\s*<cancelReasonDescription>[^<]+<\/cancelReasonDescription>/,
    );
  });

  it('separates refusal, rate limit and unknown results without leaking text', async () => {
    const run = () =>
      adapter
        .cancelLine(c, { lineId: '1', quantity: 1, reasonId: 61 })
        .then(() => null)
        .catch((e: unknown) => e as { kind: string; code: string; message: string });
    reply = soap('ClaimCancelPartialResponse', fail());
    const refusedErr = await run();
    expect(refusedErr).toMatchObject({ kind: 'permanent' });
    expect(JSON.stringify(refusedErr) + refusedErr!.message).not.toContain('gizli');
    reply = soap('ClaimCancelPartialResponse', fail('maxCallLimit.reached'));
    expect(await run()).toMatchObject({ code: 'CHANNEL_RATE_LIMITED' });
    for (const odd of [
      '<html/>',
      '',
      soap('OtherResponse', ok),
      '<!DOCTYPE x [<!ENTITY a "b">]>' + soap('ClaimCancelPartialResponse', ok),
    ]) {
      reply = odd;
      expect(await run()).toMatchObject({ kind: 'transient' });
    }
    status = 500;
    reply = 'x';
    expect(await run()).toMatchObject({ kind: 'transient' });
  });
});

describe('return claims', () => {
  const claim = `<claimReturn><attributesNames>Siyah</attributesNames><buyerEmail>gizli@n11.com</buyerEmail><buyerName>Gizli Alıcı</buyerName><buyerPhone>5000000000</buyerPhone><claimReturnId>25383473</claimReturnId><orderNumber>123456789001</orderNumber><productName>Kılıf &amp; Cam</productName><quantity>1</quantity><requestDate>01/05/2025</requestDate><returnReasonDescription>gizli açıklama</returnReasonDescription><returnReasonType>Vazgeçtim</returnReasonType><sellerTrackingNumber/><status>REQUESTED</status></claimReturn>`;

  it('reads waiting claims without buyer data', async () => {
    reply = soap(
      'ClaimReturnListResponse',
      `${ok}<claimReturnList>${claim}<claimReturn><claimReturnId>7</claimReturnId><requestDate>99/99/2025</requestDate></claimReturn><claimReturn><status>REQUESTED</status></claimReturn></claimReturnList><pagingData><currentPage>0</currentPage><pageSize>20</pageSize><totalCount>3</totalCount><pageCount>1</pageCount></pagingData>`,
    );
    const res = await adapter.listWaitingClaims(c, { page: 0 });
    expect(res).toEqual({
      items: [
        {
          claimId: '25383473',
          status: 'REQUESTED',
          requestedAt: '2025-05-01',
          orderNumber: '123456789001',
          productName: 'Kılıf & Cam',
          quantity: 1,
          reason: 'Vazgeçtim',
        },
        {
          claimId: '7',
          status: null,
          requestedAt: null,
          orderNumber: null,
          productName: null,
          quantity: null,
          reason: null,
        },
      ],
      count: 3,
      pageCount: 1,
    });
    expect(seen[0].url).toBe('/ws/returnService/');
    expect(seen[0].body).toContain('<status>REQUESTED</status>');
    expect(seen[0].body).toContain('<currentPage>0</currentPage>');
  });

  it('reads an empty list', async () => {
    reply = soap(
      'ClaimReturnListResponse',
      `${ok}<claimReturnList/><pagingData><currentPage>0</currentPage><pageSize>20</pageSize><totalCount>0</totalCount><pageCount>0</pageCount></pagingData>`,
    );
    expect(await adapter.listWaitingClaims(c, { page: 0 })).toEqual({
      items: [],
      count: 0,
      pageCount: 0,
    });
  });

  it('approves one claim', async () => {
    reply = soap('ClaimReturnApproveResponse', ok);
    await adapter.approveClaim(c, '25383473');
    expect(seen[0].body).toMatch(
      /<sch:ClaimReturnApproveRequest>[\s\S]*<\/auth>\s*<claimReturnId>25383473<\/claimReturnId>\s*<\/sch:ClaimReturnApproveRequest>/,
    );
  });

  it('denies with CAMPAIGN and empty cargo elements; reason 41 has no type', async () => {
    reply = soap('ClaimReturnDenyResponse', ok);
    await adapter.denyClaim(c, { claimId: '5', reasonId: 2, note: 'a <b> & c' });
    const el = (body: string, tag: string) =>
      new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(body)?.[1];
    const body = seen[0].body;
    expect(el(body, 'denyReasonNote')).toBe('a &lt;b&gt; &amp; c');
    expect(el(body, 'returnShipmentType')).toBe('CAMPAIGN');
    for (const tag of ['shipmentCompanyId', 'trackingNumber', 'deliveryReceiptNumber'])
      expect(el(body, tag)).toBe('');
    const order = ['</auth>', '<claimReturnId>', '<denyReasonId>', '<denyReasonNote>', '<returnShipmentType>', '<shipmentCompanyId>', '<trackingNumber>', '<deliveryReceiptNumber>', '<imageFirstUrl>', '<videoUrl>'].map((t) => body.indexOf(t));
    expect(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1]))).toBe(true);
    await adapter.denyClaim(c, { claimId: '5', reasonId: 41, note: 'x' });
    expect(el(seen[1].body, 'returnShipmentType')).toBe('');
  });
});
