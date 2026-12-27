import { createServer, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  HepsiburadaAdapter,
  MAX_HB_LABEL_BYTES,
} from '../channels/hepsiburada.adapter.js';
import { SyncError } from '../sync/sync-errors.js';

const credentials = {
  merchantId: randomUUID(),
  username: 'hb-user',
  password: randomUUID(),
  userAgent: 'hb-test-agent',
};
const expectedAuth =
  'Basic ' +
  Buffer.from(`${credentials.username}:${credentials.password}`).toString(
    'base64',
  );

interface RecordedRequest {
  method: string;
  url: string;
  body: string;
  contentType?: string;
}

const recorded: RecordedRequest[] = [];
let nextHandler: (req: RecordedRequest, res: ServerResponse) => void = (
  _req,
  res,
) => {
  res.writeHead(200).end('{}');
};

const server = createServer((req, res) => {
  if (
    req.headers.authorization !== expectedAuth ||
    req.headers['user-agent'] !== credentials.userAgent
  ) {
    res.writeHead(401).end();
    return;
  }
  let body = '';
  req.on('data', (chunk: Buffer) => {
    body += chunk.toString('utf8');
  });
  req.on('end', () => {
    const rec: RecordedRequest = {
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      body,
      contentType: req.headers['content-type'],
    };
    recorded.push(rec);
    nextHandler(rec, res);
  });
});

let adapter: HepsiburadaAdapter;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('server failed');
  vi.stubEnv('HEPSIBURADA_OMS_BASE', `http://127.0.0.1:${addr.port}`);
  adapter = new HepsiburadaAdapter();
});

afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  recorded.length = 0;
  nextHandler = (_req, res) => {
    res.writeHead(200).end('{}');
  };
});

const M = () => credentials.merchantId;

describe('HepsiburadaAdapter OMS writes & actions (INT-HB-03b/c)', () => {
  it('createPackage sends exact POST body and returns packageNumber + barcode', async () => {
    nextHandler = (_req, res) => {
      res
        .writeHead(201, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ packageNumber: 'PKG-901', barcode: 'BC-901' }));
    };
    const r = await adapter.createPackage(credentials, {
      lineItemRequests: [
        { id: 'L1', quantity: 2 },
        { id: 'L2', quantity: 1 },
      ],
      parcelQuantity: 2,
      deci: 4.5,
    });
    expect(r).toEqual({ packageNumber: 'PKG-901', barcode: 'BC-901' });
    expect(recorded).toHaveLength(1);
    expect(recorded[0].method).toBe('POST');
    expect(recorded[0].url).toBe(`/packages/merchantid/${M()}`);
    expect(JSON.parse(recorded[0].body)).toEqual({
      lineItemRequests: [
        { id: 'L1', quantity: 2 },
        { id: 'L2', quantity: 1 },
      ],
      parcelQuantity: 2,
      deci: 4.5,
    });
  });

  it('createPackage treats missing packageNumber as transient CHANNEL_BAD_RESPONSE', async () => {
    nextHandler = (_req, res) => {
      res.writeHead(201).end(JSON.stringify({ barcode: 'BC-ONLY' }));
    };
    await expect(
      adapter.createPackage(credentials, {
        lineItemRequests: [{ id: 'L1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      code: 'CHANNEL_BAD_RESPONSE',
      kind: 'transient',
    });
  });

  it('unpackPackage sends POST {} and accepts empty 204 or empty 200', async () => {
    nextHandler = (_req, res) => res.writeHead(204).end();
    await adapter.unpackPackage(credentials, 'PKG-1');
    expect(recorded[0].method).toBe('POST');
    expect(recorded[0].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-1/unpack`,
    );
    expect(JSON.parse(recorded[0].body)).toEqual({});

    nextHandler = (_req, res) => res.writeHead(200).end('');
    await expect(
      adapter.unpackPackage(credentials, 'PKG-2'),
    ).resolves.toBeUndefined();
  });

  it('markInTransit and markDelivered send exact paths and ISO dates', async () => {
    nextHandler = (_req, res) => res.writeHead(200).end('');
    const shippedDate = new Date('2026-12-27T10:15:00.000Z');
    await adapter.markInTransit(credentials, 'PKG-10', {
      trackingNumber: 'TRK-555',
      trackingUrl: 'https://kargo.example/track/555',
      shippedDate,
    });
    expect(recorded[0].method).toBe('POST');
    expect(recorded[0].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-10/intransit`,
    );
    expect(JSON.parse(recorded[0].body)).toEqual({
      trackingNumber: 'TRK-555',
      trackingUrl: 'https://kargo.example/track/555',
      shippedDate: '2026-12-27T10:15:00.000Z',
    });

    const receivedDate = new Date('2026-12-28T12:00:00.000Z');
    await adapter.markDelivered(credentials, 'PKG-10', receivedDate);
    expect(recorded[1].method).toBe('POST');
    expect(recorded[1].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-10/deliver`,
    );
    expect(JSON.parse(recorded[1].body)).toEqual({
      receivedDate: '2026-12-28T12:00:00.000Z',
    });
  });

  it('lists changeable carriers for package (changable...) and line (changeable...), filtering IsActive === false', async () => {
    nextHandler = (_req, res) => {
      res.writeHead(200).end(
        JSON.stringify([
          { Name: 'HepsiJet', ShortName: 'HEPSIJET', IsActive: true },
          { Name: 'Pasif Kargo', ShortName: 'PASIF', IsActive: false },
          { name: 'Aras Kargo', shortName: 'ARAS', isActive: true },
          { name: 'Inactive Lower', shortName: 'LOW', isActive: false },
        ]),
      );
    };
    const pkgCarriers = await adapter.listChangeableCarriersForPackage(
      credentials,
      'PKG-7',
    );
    expect(pkgCarriers).toEqual([
      { code: 'HEPSIJET', name: 'HepsiJet' },
      { code: 'ARAS', name: 'Aras Kargo' },
    ]);
    expect(recorded[0].method).toBe('GET');
    expect(recorded[0].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-7/changablecargocompanies`,
    );

    // Single object response accepted too
    nextHandler = (_req, res) => {
      res
        .writeHead(200)
        .end(JSON.stringify({ Name: 'Yurtiçi', ShortName: 'YK' }));
    };
    const lineCarriers = await adapter.listChangeableCarriersForLine(
      credentials,
      'LINE-9',
    );
    expect(lineCarriers).toEqual([{ code: 'YK', name: 'Yurtiçi' }]);
    expect(recorded[1].method).toBe('GET');
    expect(recorded[1].url).toBe(
      `/delivery/changeablecargocompanies/merchantid/${M()}/orderlineid/LINE-9`,
    );
  });

  it('changes carrier for package and line with PUT { CargoCompanyShortName }', async () => {
    nextHandler = (_req, res) => res.writeHead(204).end();
    await adapter.changePackageCarrier(credentials, 'PKG-7', 'ARAS');
    expect(recorded[0].method).toBe('PUT');
    expect(recorded[0].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-7/changecargocompany`,
    );
    expect(JSON.parse(recorded[0].body)).toEqual({
      CargoCompanyShortName: 'ARAS',
    });

    await adapter.changeLineCarrier(credentials, 'LINE-9', 'HEPSIJET');
    expect(recorded[1].method).toBe('PUT');
    expect(recorded[1].url).toBe(
      `/lineitems/merchantid/${M()}/orderlineid/LINE-9/cargocompany`,
    );
    expect(JSON.parse(recorded[1].body)).toEqual({
      CargoCompanyShortName: 'HEPSIJET',
    });
  });

  it('cancelLineByMerchant sends POST /lineitems/merchantid/M/id/{lineId}/cancelbymerchant { reasonId }', async () => {
    nextHandler = (_req, res) => res.writeHead(200).end('');
    await adapter.cancelLineByMerchant(credentials, 'LINE-42', 12);
    expect(recorded[0].method).toBe('POST');
    expect(recorded[0].url).toBe(
      `/lineitems/merchantid/${M()}/id/LINE-42/cancelbymerchant`,
    );
    expect(JSON.parse(recorded[0].body)).toEqual({ reasonId: 12 });
  });

  it('getPackageLabel decodes single PDF, rejects non-PDF, >5MB, and multiple labels', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\nhello\n%%EOF');
    nextHandler = (_req, res) => {
      res.writeHead(200).end(
        JSON.stringify({
          data: [pdfBytes.toString('base64')],
          format: 'pdf',
        }),
      );
    };
    const out = await adapter.getPackageLabel(credentials, 'PKG-LBL');
    expect(out.equals(pdfBytes)).toBe(true);
    expect(recorded[0].method).toBe('GET');
    expect(recorded[0].url).toBe(
      `/packages/merchantid/${M()}/packagenumber/PKG-LBL/labels?format=pdf`,
    );

    // Multiple labels -> CHANNEL_LABEL_MULTIPLE permanent
    nextHandler = (_req, res) => {
      res.writeHead(200).end(
        JSON.stringify({
          data: [pdfBytes.toString('base64'), pdfBytes.toString('base64')],
          format: 'pdf',
        }),
      );
    };
    await expect(
      adapter.getPackageLabel(credentials, 'PKG-LBL'),
    ).rejects.toMatchObject({
      code: 'CHANNEL_LABEL_MULTIPLE',
      kind: 'permanent',
    });

    // Non-PDF -> CHANNEL_BAD_RESPONSE transient
    nextHandler = (_req, res) => {
      res.writeHead(200).end(
        JSON.stringify({
          data: [Buffer.from('NOT-A-PDF').toString('base64')],
          format: 'pdf',
        }),
      );
    };
    await expect(
      adapter.getPackageLabel(credentials, 'PKG-LBL'),
    ).rejects.toMatchObject({
      code: 'CHANNEL_BAD_RESPONSE',
      kind: 'transient',
    });

    // Over 5 MB -> CHANNEL_BAD_RESPONSE transient
    const huge = Buffer.concat([
      Buffer.from('%PDF-1.4'),
      Buffer.alloc(MAX_HB_LABEL_BYTES),
    ]);
    nextHandler = (_req, res) => {
      res
        .writeHead(200)
        .end(JSON.stringify({ data: [huge.toString('base64')], format: 'pdf' }));
    };
    await expect(
      adapter.getPackageLabel(credentials, 'PKG-LBL'),
    ).rejects.toMatchObject({
      code: 'CHANNEL_BAD_RESPONSE',
      kind: 'transient',
    });
  });

  it('listWaitingClaims uses capital merchantId and parses array and envelope shapes', async () => {
    nextHandler = (_req, res) => {
      res.writeHead(200).end(
        JSON.stringify({
          claims: [
            {
              number: '123456',
              status: 'AwaitingAction',
              claimDate: '2026-12-20T09:00:00Z',
              orderNumber: 'HB-99',
            },
            {
              claimNumber: 789012,
              status: null,
              createdAt: null,
              orderNumber: 123, // non-string orderNumber ignored -> null
            },
          ],
        }),
      );
    };
    const page = await adapter.listWaitingClaims(credentials, {
      offset: 0,
      limit: 100,
    });
    expect(recorded[0].method).toBe('GET');
    expect(recorded[0].url).toBe(
      `/claims/merchantId/${M()}/status/AwaitingAction?offset=0&limit=100`,
    );
    expect(page).toEqual({
      count: 2,
      items: [
        {
          claimNumber: '123456',
          status: 'AwaitingAction',
          createdAt: '2026-12-20T09:00:00Z',
          orderNumber: 'HB-99',
        },
        {
          claimNumber: '789012',
          status: null,
          createdAt: null,
          orderNumber: null,
        },
      ],
    });

    // Bare array shape also accepted
    nextHandler = (_req, res) => {
      res
        .writeHead(200)
        .end(JSON.stringify([{ claimNumber: '555', status: 'AwaitingAction' }]));
    };
    const bare = await adapter.listWaitingClaims(credentials, { offset: 10 });
    expect(bare.items).toEqual([
      {
        claimNumber: '555',
        status: 'AwaitingAction',
        createdAt: null,
        orderNumber: null,
      },
    ]);
  });

  it('acceptClaim and rejectClaim send exact paths and JSON payloads', async () => {
    nextHandler = (_req, res) => res.writeHead(200).end('');
    await adapter.acceptClaim(credentials, '987654321', 'Refund');
    expect(recorded[0].method).toBe('POST');
    expect(recorded[0].url).toBe('/claims/number/987654321/accept');
    expect(JSON.parse(recorded[0].body)).toEqual({ FinalizedWith: 'Refund' });

    await adapter.rejectClaim(
      credentials,
      '987654321',
      'ProductIsDamaged',
      '  Ürün hasarlı geldi  ',
    );
    expect(recorded[1].method).toBe('POST');
    expect(recorded[1].url).toBe('/claims/number/987654321/reject');
    expect(JSON.parse(recorded[1].body)).toEqual({
      ClaimRejectionReason: 'ProductIsDamaged',
      MerchantStatement: 'Ürün hasarlı geldi',
    });
  });

  it('refuses invalid path ids and payloads without making HTTP calls', async () => {
    await expect(
      adapter.unpackPackage(credentials, '../evil'),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD', kind: 'permanent' });
    await expect(
      adapter.markInTransit(credentials, 'PKG-1', {
        trackingNumber: 'TRK',
        trackingUrl: 'http://insecure.example/t',
        shippedDate: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD', kind: 'permanent' });
    await expect(
      adapter.cancelLineByMerchant(credentials, 'L1', 999 as never),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD', kind: 'permanent' });
    await expect(
      adapter.acceptClaim(credentials, 'abc', 'Refund'),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD', kind: 'permanent' });
    await expect(
      adapter.rejectClaim(credentials, '123', 'Other', '   '),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD', kind: 'permanent' });
    expect(recorded).toHaveLength(0);
  });

  it('maps HTTP errors, redirects, and malformed JSON safely without leaking credentials or marketplace text', async () => {
    nextHandler = (_req, res) => {
      res.writeHead(502).end(`secret:${credentials.password}`);
    };
    const err502 = await adapter
      .unpackPackage(credentials, 'PKG-1')
      .catch((e: unknown) => e);
    expect(err502).toBeInstanceOf(SyncError);
    expect(err502).toMatchObject({ code: 'CHANNEL_HTTP_502', kind: 'transient' });
    expect(String(err502)).not.toContain(credentials.password);

    // Redirect rejected by redirect: 'error'
    nextHandler = (_req, res) => {
      res.writeHead(302, { Location: 'https://elsewhere.invalid' }).end();
    };
    await expect(
      adapter.unpackPackage(credentials, 'PKG-1'),
    ).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE', kind: 'transient' });

    // Corrupted JSON -> CHANNEL_BAD_RESPONSE transient
    nextHandler = (_req, res) => {
      res.writeHead(200).end('<html>bad</html>');
    };
    await expect(
      adapter.getOrderDetail(credentials, 'HB-1'),
    ).rejects.toMatchObject({
      code: 'CHANNEL_BAD_RESPONSE',
      kind: 'transient',
    });
  });
});
