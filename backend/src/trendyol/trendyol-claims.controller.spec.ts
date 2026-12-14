import { describe, expect, it, vi } from 'vitest';
import { TrendyolAdapter } from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import {
  parseApproveBody,
  parseRejectBody,
  sniffClaimFile,
  TrendyolClaimsController,
} from './trendyol-claims.controller.js';

const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };
const CI = 'f9da2317-876b-4b86-b8f7-0535c3b65731';
const user = { sub: 'u1' } as never;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const PDF = Buffer.from('%PDF-1.4 x');
const b64 = (b: Buffer) => b.toString('base64');
const C = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-000000000002';

describe('TrendyolAdapter claim writes (INT-TY-03c-2)', () => {
  it('approves with claimLineItemIdList', async () => {
    const f = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.approveClaimItems(creds, 'abc-1', [CI]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://x.test/integration/order/sellers/123/claims/abc-1/items/approve',
    );
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({
      claimLineItemIdList: [CI],
      params: {},
    });
  });

  it('rejects as multipart without files and ignores the body', async () => {
    const f = vi.fn(() =>
      Promise.resolve(new Response('{"dontShipBack":true}', { status: 200 })),
    );
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.rejectClaimItems(creds, 'abc-1', [CI, 'x2'], 451, ' analiz ');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://x.test/integration/order/sellers/123/claims/abc-1/issue',
    );
    expect(init.method).toBe('POST');
    const form = init.body as FormData;
    expect(form.get('claimIssueReasonId')).toBe('451');
    expect(form.get('claimItemIdList')).toBe(`${CI},x2`);
    expect(form.get('description')).toBe('analiz');
    expect(
      (init.headers as Record<string, string>)['Content-Type'],
    ).toBeUndefined();
  });

  it('rejects with attachments in the files field', async () => {
    const f = vi.fn(() => Promise.resolve(new Response('', { status: 200 })));
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.rejectClaimItems(creds, 'c1', [CI], 201, 'farklı', [
      { name: 'a.png', contentType: 'image/png', data: PNG },
      { name: 'b.pdf', contentType: 'application/pdf', data: PDF },
    ]);
    const form = (f.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as FormData;
    const files = form.getAll('files') as File[];
    expect(files.map((x) => [x.name, x.type, x.size])).toEqual([
      ['a.png', 'image/png', PNG.length],
      ['b.pdf', 'application/pdf', PDF.length],
    ]);
    expect(form.get('claimIssueReasonId')).toBe('201');
  });

  it('refuses bad input without calling Trendyol', async () => {
    const f = vi.fn();
    const a = new TrendyolAdapter('https://x.test', f as never);
    await expect(a.approveClaimItems(creds, 'a/b', [CI])).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    await expect(a.approveClaimItems(creds, 'a', [])).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    await expect(
      a.rejectClaimItems(creds, 'a', [CI], 51 as never, 'x'),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    await expect(
      a.rejectClaimItems(creds, 'a', [CI], 1651, 'x'.repeat(501)),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    const png = { name: 'a.png', contentType: 'image/png' as const, data: PNG };
    await expect(
      a.rejectClaimItems(creds, 'a', [CI], 451, 'x', [png]),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    await expect(
      a.rejectClaimItems(creds, 'a', [CI], 51, 'x', [png, png, png, png]),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    await expect(
      a.rejectClaimItems(creds, 'a', [CI], 51, 'x', [
        { ...png, name: '../a.png' },
      ]),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('claim body parsing', () => {
  it('accepts valid bodies', () => {
    expect(parseApproveBody({ claimItemIds: [CI] })).toEqual({
      claimItemIds: [CI],
    });
    expect(
      parseRejectBody({
        claimItemIds: [CI],
        reasonId: 1651,
        description: ' gelmedi ',
      }),
    ).toEqual({
      claimItemIds: [CI],
      reasonId: 1651,
      description: 'gelmedi',
      files: [],
    });
    const withFiles = parseRejectBody({
      claimItemIds: [CI],
      reasonId: 201,
      description: 'farklı ürün',
      files: [
        { name: 'C:\\x\\../../etc/foto.exe', data: b64(PNG) },
        { name: 'tutanak.pdf', data: b64(PDF) },
      ],
    });
    expect(withFiles.files.map((f) => [f.name, f.contentType])).toEqual([
      ['foto.png', 'image/png'],
      ['tutanak.pdf', 'application/pdf'],
    ]);
    expect(withFiles.files[0].data.equals(PNG)).toBe(true);
  });

  it('detects file types by their first bytes only', () => {
    expect(sniffClaimFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      'image/jpeg',
    );
    expect(sniffClaimFile(PNG)).toBe('image/png');
    expect(sniffClaimFile(PDF)).toBe('application/pdf');
    expect(sniffClaimFile(Buffer.from('<svg/>'))).toBeNull();
    expect(sniffClaimFile(Buffer.from('MZ'))).toBeNull();
  });

  it.each([
    [parseApproveBody, { claimItemIds: [] }],
    [parseApproveBody, { claimItemIds: [CI, CI] }],
    [parseApproveBody, { claimItemIds: ['a b'] }],
    [parseApproveBody, { claimItemIds: [CI], x: 1 }],
    [parseRejectBody, { claimItemIds: [CI], reasonId: 51, description: 'x' }],
    [parseRejectBody, { claimItemIds: [CI], reasonId: 451, description: ' ' }],
    [parseRejectBody, { claimItemIds: [CI], reasonId: 451 }],
    [parseRejectBody, { claimItemIds: [CI], reasonId: 2101, description: 'x' }],
    [
      parseRejectBody,
      { claimItemIds: [CI], reasonId: 51, description: 'x', files: [] },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 451,
        description: 'x',
        files: [{ name: 'a.png', data: b64(PNG) }],
      },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 51,
        description: 'x',
        files: [{ name: 'a.svg', data: b64(Buffer.from('<svg/>')) }],
      },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 51,
        description: 'x',
        files: [{ name: 'a.png', data: 'not base64!' }],
      },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 51,
        description: 'x',
        files: Array.from({ length: 4 }, () => ({
          name: 'a.png',
          data: b64(PNG),
        })),
      },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 51,
        description: 'x',
        files: [
          {
            name: 'big.pdf',
            data: b64(Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)])),
          },
        ],
      },
    ],
    [
      parseRejectBody,
      {
        claimItemIds: [CI],
        reasonId: 51,
        description: 'x',
        files: [{ name: 'a.png', data: b64(PNG), x: 1 }],
      },
    ],
    [
      parseRejectBody,
      { claimItemIds: [CI], reasonId: 451, description: 'x', extra: 1 },
    ],
  ] as const)('refuses %#', (fn, body) => {
    expect(() => (fn as (b: unknown) => unknown)(body)).toThrow(
      'Geçersiz istek',
    );
  });
});

function setup(opts: { channel?: string; live?: boolean } = {}) {
  const access = { assertCompanyPermission: vi.fn(() => Promise.resolve()) };
  const channels = {
    get: vi.fn(() =>
      Promise.resolve({ data: { channel: opts.channel ?? 'trendyol' } }),
    ),
    credentialsFor: vi.fn(() => Promise.resolve(creds)),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const adapter = {
    listClaims: vi.fn(() =>
      Promise.resolve({
        items: [
          {
            claimId: 'c1',
            claimItemId: 'i1',
            orderNumber: '9',
            orderLineId: '8',
            status: 'WaitingInAction',
          },
          {
            claimId: 'c2',
            claimItemId: 'i2',
            orderNumber: '9',
            orderLineId: '8',
            status: 'Accepted',
          },
        ],
        totalPages: 1,
        invalid: 0,
      }),
    ),
    approveClaimItems: vi.fn(() => Promise.resolve()),
    rejectClaimItems: vi.fn(() => Promise.resolve()),
  };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const c = new TrendyolClaimsController(
    access as never,
    audit as never,
    channels as never,
    { liveCallsAllowed: opts.live ?? true } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { c, access, adapter, hits, limiter, audit };
}

const code = (e: unknown) =>
  (e as { getResponse(): { code: string } }).getResponse().code;

describe('TrendyolClaimsController (INT-TY-03c-2)', () => {
  it('lists only WaitingInAction items in 14-day windows', async () => {
    const { c, adapter } = setup();
    const r = await c.waiting(user, C, A, '30');
    const one = {
      claimId: 'c1',
      claimItemId: 'i1',
      orderNumber: '9',
      orderLineId: '8',
    };
    expect(r.data).toEqual([one, one, one]);
    expect(adapter.listClaims).toHaveBeenCalledTimes(3);
    const [, s, e] = adapter.listClaims.mock.calls[2] as unknown as [
      unknown,
      Date,
      Date,
    ];
    expect(e.getTime() - s.getTime()).toBe(2 * 86_400_000);
  });

  it('approves and rejects one claim with locks', async () => {
    const { c, adapter, hits, audit } = setup();
    await expect(
      c.approve(user, C, A, 'c1', { claimItemIds: ['i1'] }),
    ).resolves.toEqual({ data: { claimId: 'c1', approved: 1 } });
    expect(adapter.approveClaimItems).toHaveBeenCalledWith(creds, 'c1', ['i1']);
    expect(hits.hit).toHaveBeenCalledWith(`claims-write:${A}:c1`, {
      limit: 1,
      windowMs: 60_000,
    });
    await c.reject(user, C, A, 'c2', {
      claimItemIds: ['i2'],
      reasonId: 451,
      description: 'analiz',
    });
    expect(adapter.rejectClaimItems).toHaveBeenCalledWith(
      creds,
      'c2',
      ['i2'],
      451,
      'analiz',
      [],
    );
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        after: { accountId: A, claimId: 'c2', rejected: ['i2'], reasonId: 451 },
      }),
    );
  });

  it('refuses non-Trendyol accounts and live-off before any call', async () => {
    for (const [opts, expected] of [
      [{ channel: 'hepsiburada' }, 'CHANNEL_NOT_SUPPORTED'],
      [{ live: false }, 'SYNC_LIVE_CALLS_DISABLED'],
    ] as const) {
      const { c, adapter, limiter } = setup(opts);
      const e = await c
        .approve(user, C, A, 'c1', { claimItemIds: ['i1'] })
        .catch((x) => x);
      expect(code(e)).toBe(expected);
      expect(limiter.take).not.toHaveBeenCalled();
      expect(adapter.approveClaimItems).not.toHaveBeenCalled();
    }
  });

  it('validates claim id and days', async () => {
    const { c } = setup();
    await expect(
      c.approve(user, C, A, 'a/b', { claimItemIds: ['i1'] }),
    ).rejects.toThrow('Geçersiz istek');
    await expect(c.waiting(user, C, A, '61')).rejects.toThrow('Geçersiz istek');
  });

  it('maps timeout to 504 and rejection to 502', async () => {
    const { c, adapter } = setup();
    adapter.approveClaimItems.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    const e1 = await c
      .approve(user, C, A, 'c1', { claimItemIds: ['i1'] })
      .catch((x) => x);
    expect(e1.getStatus()).toBe(504);
    adapter.approveClaimItems.mockRejectedValueOnce(
      new SyncError('CHANNEL_REJECTED_400', 'permanent') as never,
    );
    const e2 = await c
      .approve(user, C, A, 'c3', { claimItemIds: ['i1'] })
      .catch((x) => x);
    expect(e2.getStatus()).toBe(502);
  });
});
