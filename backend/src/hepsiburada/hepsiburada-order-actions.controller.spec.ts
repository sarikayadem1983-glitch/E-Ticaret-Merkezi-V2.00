import { StreamableFile } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { HbOrderLine } from '../channels/hepsiburada.adapter.js';
import { httpFailure, SyncError } from '../sync/sync-errors.js';
import {
  HB_ACTION_USER_LIMIT,
  HB_SAME_ACTION_LIMIT,
  HepsiburadaOrderActionsController,
  parseCancelBody,
  parseCarrierBody,
  parseEmptyBody,
  parsePackageBody,
  parseShipBody,
} from './hepsiburada-order-actions.controller.js';

const user = { sub: 'u1' } as never;
const ITEM_1 = '00000000-0000-4000-8000-000000000011';
const ITEM_2 = '00000000-0000-4000-8000-000000000022';
const ITEM_OTHER = '00000000-0000-4000-8000-000000000099';
const creds = {
  merchantId: '00000000-0000-4000-8000-000000000001',
  username: 'u',
  password: 'p',
  userAgent: 'ua',
};

const makeLine = (over: Partial<HbOrderLine> = {}): HbOrderLine => ({
  externalLineId: 'L1',
  orderNumber: 'HB-100',
  orderedAt: new Date('2026-12-20T10:00:00Z'),
  hbSku: 'HBSKU1',
  merchantSku: 'MSKU1',
  name: 'Ürün 1',
  quantity: 2,
  unitPrice: '50.00',
  lineTotal: '100.00',
  currency: 'TRY',
  vatRate: '20',
  status: 'Open',
  packageNumber: null,
  ...over,
});

const baseOrder = {
  id: 'o1',
  companyId: 'c1',
  channel: 'hepsiburada',
  channelAccountId: 'a1',
  externalOrderNo: 'HB-100',
  status: 'created',
  items: [
    { id: ITEM_1, externalLineId: 'L1', quantity: 2 },
    { id: ITEM_2, externalLineId: 'L2', quantity: 1 },
  ],
};

function setup(
  opts: {
    order?: Record<string, unknown>;
    live?: boolean;
    detailLines?: HbOrderLine[];
    invalidLines?: number;
    carriers?: { code: string; name: string }[];
  } = {},
) {
  const orderRow = { ...baseOrder, ...opts.order };
  const orders = {
    channelStatusTarget: vi.fn(() => Promise.resolve(orderRow)),
    cargoLabelTarget: vi.fn(() =>
      Promise.resolve({
        id: orderRow.id,
        companyId: orderRow.companyId,
        channel: orderRow.channel,
        channelAccountId: orderRow.channelAccountId,
        externalOrderNo: orderRow.externalOrderNo,
        trackingNo: null,
      }),
    ),
    recordChannelStatusWrite: vi.fn(() => Promise.resolve()),
  };
  const channels = {
    credentialsFor: vi.fn(() => Promise.resolve(creds)),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const pdf = Buffer.from('%PDF-1.4\nlabel');
  const adapter = {
    getOrderDetail: vi.fn(() =>
      Promise.resolve({
        orderNumber: 'HB-100',
        orderedAt: new Date('2026-12-20T10:00:00Z'),
        lines: opts.detailLines ?? [makeLine()],
        invalidLines: opts.invalidLines ?? 0,
      }),
    ),
    createPackage: vi.fn(() =>
      Promise.resolve({ packageNumber: 'PKG-1', barcode: 'BC-1' }),
    ),
    unpackPackage: vi.fn(() => Promise.resolve()),
    listChangeableCarriersForPackage: vi.fn(() =>
      Promise.resolve(opts.carriers ?? [{ code: 'ARAS', name: 'Aras Kargo' }]),
    ),
    listChangeableCarriersForLine: vi.fn(() =>
      Promise.resolve(opts.carriers ?? [{ code: 'ARAS', name: 'Aras Kargo' }]),
    ),
    changePackageCarrier: vi.fn(() => Promise.resolve()),
    changeLineCarrier: vi.fn(() => Promise.resolve()),
    markInTransit: vi.fn(() => Promise.resolve()),
    markDelivered: vi.fn(() => Promise.resolve()),
    cancelLineByMerchant: vi.fn(() => Promise.resolve()),
    getPackageLabel: vi.fn(() => Promise.resolve(pdf)),
  };
  const controller = new HepsiburadaOrderActionsController(
    orders as never,
    channels as never,
    { liveCallsAllowed: opts.live ?? true } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { controller, orders, channels, limiter, hits, adapter, pdf };
}

const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => {
      const ex = e as {
        getStatus(): number;
        getResponse(): { code: string; message?: string };
      };
      return {
        status: ex.getStatus(),
        code: ex.getResponse().code,
        message: ex.getResponse().message,
      };
    },
  );

describe('strict body parsers', () => {
  it('validates package body', () => {
    expect(parsePackageBody({})).toEqual({});
    expect(parsePackageBody({ parcelQuantity: 3, deci: 12.5 })).toEqual({
      parcelQuantity: 3,
      deci: 12.5,
    });
    for (const bad of [
      null,
      [],
      { parcelQuantity: 0 },
      { parcelQuantity: 100 },
      { parcelQuantity: 1.5 },
      { deci: 0 },
      { deci: -1 },
      { deci: 1001 },
      { extra: 1 },
    ]) {
      expect(() => parsePackageBody(bad)).toThrow('Geçersiz istek');
    }
  });

  it('validates empty body', () => {
    // The panel sends unpack and deliver without a body.
    for (const ok of [{}, undefined, null]) {
      expect(parseEmptyBody(ok)).toEqual({});
    }
    for (const bad of ['x', [], { a: 1 }]) {
      expect(() => parseEmptyBody(bad)).toThrow('Geçersiz istek');
    }
  });

  it('validates carrier body', () => {
    expect(parseCarrierBody({ carrier: ' ARAS ' })).toEqual({
      carrier: 'ARAS',
    });
    for (const bad of [
      null,
      {},
      { carrier: '' },
      { carrier: 'x'.repeat(65) },
      { carrier: 'ARAS', extra: 1 },
    ]) {
      expect(() => parseCarrierBody(bad)).toThrow('Geçersiz istek');
    }
  });

  it('validates ship body', () => {
    expect(parseShipBody({ trackingNumber: ' TRK1 ' })).toEqual({
      trackingNumber: 'TRK1',
    });
    expect(
      parseShipBody({
        trackingNumber: 'TRK1',
        trackingUrl: 'https://kargo.example/track/1',
      }),
    ).toEqual({
      trackingNumber: 'TRK1',
      trackingUrl: 'https://kargo.example/track/1',
    });
    for (const bad of [
      null,
      {},
      { trackingNumber: '   ' },
      { trackingNumber: 'x'.repeat(65) },
      { trackingNumber: 'T1', trackingUrl: 'http://kargo.example/1' },
      { trackingNumber: 'T1', trackingUrl: 'https://user:pass@kargo.example/1' },
      { trackingNumber: 'T1', extra: true },
    ]) {
      expect(() => parseShipBody(bad)).toThrow('Geçersiz istek');
    }
  });

  it('validates cancel body', () => {
    expect(parseCancelBody({ itemId: ITEM_1, reasonId: 12 })).toEqual({
      itemId: ITEM_1,
      reasonId: 12,
    });
    for (const bad of [
      null,
      { itemId: ITEM_1 },
      { itemId: 'not-a-uuid', reasonId: 12 },
      { itemId: ITEM_1, reasonId: 99 },
      { itemId: ITEM_1, reasonId: '12' },
      { itemId: ITEM_1, reasonId: 12, extra: 1 },
    ]) {
      expect(() => parseCancelBody(bad)).toThrow('Geçersiz istek');
    }
  });
});

describe('HepsiburadaOrderActionsController', () => {
  it('enforces order access, channel, status gate, and liveCallsAllowed before any live call', async () => {
    // Non-hepsiburada channel
    const s1 = setup({ order: { channel: 'trendyol' } });
    expect(await failure(s1.controller.createPackage(user, 'o1', {}))).toEqual({
      status: 422,
      code: 'CHANNEL_STATUS_NOT_SUPPORTED',
      message: expect.any(String),
    });
    expect(s1.hits.hit).not.toHaveBeenCalled();
    expect(s1.adapter.getOrderDetail).not.toHaveBeenCalled();

    // Local status gate: ship refused when already delivered; deliver refused when created
    const s2 = setup({ order: { status: 'delivered' } });
    expect(
      await failure(s2.controller.ship(user, 'o1', { trackingNumber: 'T1' })),
    ).toMatchObject({ status: 422, code: 'CHANNEL_STATUS_NOT_ALLOWED' });

    const s3 = setup({ order: { status: 'created' } });
    expect(await failure(s3.controller.deliver(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'CHANNEL_STATUS_NOT_ALLOWED',
    });

    // Live calls off
    const s4 = setup({ live: false });
    expect(await failure(s4.controller.createPackage(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'SYNC_LIVE_CALLS_DISABLED',
    });
    expect(s4.hits.hit).not.toHaveBeenCalled();
    expect(s4.channels.credentialsFor).not.toHaveBeenCalled();
    expect(s4.limiter.take).not.toHaveBeenCalled();
  });

  it('package sends live quantities of active lines, ignores cancelled lines, takes budget twice, and audits', async () => {
    const { controller, adapter, limiter, hits, orders } = setup({
      detailLines: [
        makeLine({ externalLineId: 'L1', quantity: 3, status: 'Open' }),
        makeLine({
          externalLineId: 'L2',
          quantity: 1,
          status: 'CancelledByMerchant',
        }),
      ],
    });
    const res = await controller.createPackage(user, 'o1', {
      parcelQuantity: 2,
      deci: 5,
    });
    expect(res).toEqual({
      data: { packageNumber: 'PKG-1', barcode: 'BC-1' },
    });
    expect(adapter.createPackage).toHaveBeenCalledWith(creds, {
      lineItemRequests: [{ id: 'L1', quantity: 3 }],
      parcelQuantity: 2,
      deci: 5,
    });
    expect(limiter.take).toHaveBeenCalledTimes(2);
    expect(hits.hit).toHaveBeenNthCalledWith(
      1,
      'hb-order-action:u1',
      HB_ACTION_USER_LIMIT,
    );
    expect(hits.hit).toHaveBeenNthCalledWith(
      2,
      'hb-order-action:o1:package',
      HB_SAME_ACTION_LIMIT,
    );
    expect(orders.recordChannelStatusWrite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      expect.objectContaining({
        status: 'hb_package',
        packageNumber: 'PKG-1',
        outcome: 'sent',
      }),
    );
  });

  it('package refuses HB_ALREADY_PACKAGED and HB_NO_PACKABLE_LINES', async () => {
    const s1 = setup({
      detailLines: [
        makeLine({ externalLineId: 'L1', packageNumber: 'PKG-1' }),
        makeLine({ externalLineId: 'L2', packageNumber: null }),
      ],
    });
    expect(await failure(s1.controller.createPackage(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'HB_ALREADY_PACKAGED',
    });
    expect(s1.adapter.createPackage).not.toHaveBeenCalled();

    const s2 = setup({
      detailLines: [makeLine({ status: 'CancelledByCustomer' })],
    });
    expect(await failure(s2.controller.createPackage(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'HB_NO_PACKABLE_LINES',
    });
  });

  it('unpack, ship, deliver enforce HB_NOT_PACKAGED and HB_MULTIPLE_PACKAGES and succeed on single package', async () => {
    // 0 packages -> HB_NOT_PACKAGED
    const s0 = setup({ detailLines: [makeLine({ packageNumber: null })] });
    expect(await failure(s0.controller.unpack(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'HB_NOT_PACKAGED',
    });
    expect(
      await failure(s0.controller.ship(user, 'o1', { trackingNumber: 'T1' })),
    ).toMatchObject({ status: 422, code: 'HB_NOT_PACKAGED' });

    // 2 packages -> HB_MULTIPLE_PACKAGES
    const s2 = setup({
      order: { status: 'shipped' },
      detailLines: [
        makeLine({ externalLineId: 'L1', packageNumber: 'PKG-1' }),
        makeLine({ externalLineId: 'L2', packageNumber: 'PKG-2' }),
      ],
    });
    expect(await failure(s2.controller.deliver(user, 'o1', {}))).toMatchObject({
      status: 422,
      code: 'HB_MULTIPLE_PACKAGES',
    });

    // Happy paths
    const sOk = setup({
      order: { status: 'picking' },
      detailLines: [makeLine({ packageNumber: 'PKG-9' })],
    });
    expect(await sOk.controller.unpack(user, 'o1', {})).toEqual({
      data: { packageNumber: 'PKG-9' },
    });
    expect(
      await sOk.controller.ship(user, 'o1', {
        trackingNumber: 'TRK-9',
        trackingUrl: 'https://kargo.example/9',
      }),
    ).toEqual({ data: { packageNumber: 'PKG-9' } });
    expect(sOk.adapter.markInTransit).toHaveBeenCalledWith(
      creds,
      'PKG-9',
      expect.objectContaining({
        trackingNumber: 'TRK-9',
        trackingUrl: 'https://kargo.example/9',
      }),
    );

    const sDel = setup({
      order: { status: 'undelivered' },
      detailLines: [makeLine({ packageNumber: 'PKG-9' })],
    });
    expect(await sDel.controller.deliver(user, 'o1', {})).toEqual({
      data: { packageNumber: 'PKG-9' },
    });
    expect(sDel.adapter.markDelivered).toHaveBeenCalledWith(
      creds,
      'PKG-9',
      expect.any(Date),
    );
  });

  it('carriers and carrier handle packaged, single-line unpackaged, HB_CARRIER_MULTI_LINE, and HB_CARRIER_NOT_AVAILABLE', async () => {
    // Packaged
    const sPkg = setup({
      detailLines: [makeLine({ packageNumber: 'PKG-5' })],
      carriers: [{ code: 'HEPSIJET', name: 'HepsiJet' }],
    });
    expect(await sPkg.controller.carriers(user, 'o1')).toEqual({
      data: { packaged: true, carriers: [{ code: 'HEPSIJET', name: 'HepsiJet' }] },
    });
    expect(
      await sPkg.controller.changeCarrier(user, 'o1', { carrier: 'HEPSIJET' }),
    ).toEqual({ data: { sent: 'HEPSIJET' } });
    expect(sPkg.adapter.changePackageCarrier).toHaveBeenCalledWith(
      creds,
      'PKG-5',
      'HEPSIJET',
    );
    // Detail + carriers list + write = 3 budget calls on changeCarrier
    expect(sPkg.limiter.take).toHaveBeenCalledTimes(2 + 3);

    // Unpackaged single active line
    const sLine = setup({
      detailLines: [makeLine({ externalLineId: 'L1', packageNumber: null })],
      carriers: [{ code: 'ARAS', name: 'Aras Kargo' }],
    });
    expect(await sLine.controller.carriers(user, 'o1')).toEqual({
      data: { packaged: false, carriers: [{ code: 'ARAS', name: 'Aras Kargo' }] },
    });
    expect(
      await sLine.controller.changeCarrier(user, 'o1', { carrier: 'ARAS' }),
    ).toEqual({ data: { sent: 'ARAS' } });
    expect(sLine.adapter.changeLineCarrier).toHaveBeenCalledWith(
      creds,
      'L1',
      'ARAS',
    );

    // Carrier not in live list -> HB_CARRIER_NOT_AVAILABLE
    expect(
      await failure(
        sLine.controller.changeCarrier(user, 'o1', { carrier: 'UNKNOWN' }),
      ),
    ).toMatchObject({ status: 422, code: 'HB_CARRIER_NOT_AVAILABLE' });

    // Unpackaged multi-line -> HB_CARRIER_MULTI_LINE
    const sMulti = setup({
      detailLines: [
        makeLine({ externalLineId: 'L1', packageNumber: null }),
        makeLine({ externalLineId: 'L2', packageNumber: null }),
      ],
    });
    expect(await failure(sMulti.controller.carriers(user, 'o1'))).toEqual({
      status: 422,
      code: 'HB_CARRIER_MULTI_LINE',
      message: 'Önce siparişi paketleyin',
    });
    expect(
      await failure(
        sMulti.controller.changeCarrier(user, 'o1', { carrier: 'ARAS' }),
      ),
    ).toEqual({
      status: 422,
      code: 'HB_CARRIER_MULTI_LINE',
      message: 'Önce siparişi paketleyin',
    });
  });

  it('cancel checks 404 item membership, HB_LINE_NOT_CANCELLABLE, per-item cooldown, and sends cancelLineByMerchant', async () => {
    const s404 = setup();
    expect(
      await failure(
        s404.controller.cancel(user, 'o1', { itemId: ITEM_OTHER, reasonId: 12 }),
      ),
    ).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(s404.adapter.getOrderDetail).not.toHaveBeenCalled();

    // Packaged line -> HB_LINE_NOT_CANCELLABLE
    const sPkg = setup({
      detailLines: [makeLine({ externalLineId: 'L1', packageNumber: 'PKG-1' })],
    });
    expect(
      await failure(
        sPkg.controller.cancel(user, 'o1', { itemId: ITEM_1, reasonId: 12 }),
      ),
    ).toMatchObject({ status: 422, code: 'HB_LINE_NOT_CANCELLABLE' });

    // Already cancelled line -> HB_LINE_NOT_CANCELLABLE
    const sCanc = setup({
      detailLines: [
        makeLine({ externalLineId: 'L1', status: 'CancelledByMerchant' }),
      ],
    });
    expect(
      await failure(
        sCanc.controller.cancel(user, 'o1', { itemId: ITEM_1, reasonId: 12 }),
      ),
    ).toMatchObject({ status: 422, code: 'HB_LINE_NOT_CANCELLABLE' });

    // Happy path
    const sOk = setup({
      detailLines: [makeLine({ externalLineId: 'L1', status: 'Open' })],
    });
    expect(
      await sOk.controller.cancel(user, 'o1', { itemId: ITEM_1, reasonId: 83 }),
    ).toEqual({ data: { itemId: ITEM_1 } });
    expect(sOk.hits.hit).toHaveBeenLastCalledWith(
      `hb-order-action:o1:cancel:${ITEM_1}`,
      HB_SAME_ACTION_LIMIT,
    );
    expect(sOk.adapter.cancelLineByMerchant).toHaveBeenCalledWith(
      creds,
      'L1',
      83,
    );
  });

  it('label uses cargoLabelTarget, checks single package, and returns a StreamableFile PDF', async () => {
    const { controller, orders, adapter, limiter, pdf } = setup({
      detailLines: [makeLine({ packageNumber: 'PKG-L1' })],
    });
    const file = await controller.label(user, 'o1');
    expect(orders.cargoLabelTarget).toHaveBeenCalledWith(user, 'o1');
    expect(orders.channelStatusTarget).not.toHaveBeenCalled();
    expect(limiter.take).toHaveBeenCalledTimes(2);
    expect(adapter.getPackageLabel).toHaveBeenCalledWith(creds, 'PKG-L1');
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toMatchObject({
      type: 'application/pdf',
      disposition: 'attachment; filename="hb-PKG-L1.pdf"',
      length: pdf.length,
    });
  });

  it('maps transient write errors to 504 CHANNEL_RESULT_UNKNOWN with unknown audit, read errors to 502, and swallows audit errors', async () => {
    // Transient write -> 504 + audit outcome: unknown
    const sTr = setup({
      detailLines: [makeLine({ packageNumber: 'PKG-1' })],
    });
    sTr.adapter.unpackPackage.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    expect(await failure(sTr.controller.unpack(user, 'o1', {}))).toEqual({
      status: 504,
      code: 'CHANNEL_RESULT_UNKNOWN',
      message:
        'Hepsiburada net yanıt vermedi; sonuç belirsiz, siparişleri yeniden çekin',
    });
    expect(sTr.orders.recordChannelStatusWrite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      expect.objectContaining({ status: 'hb_unpack', outcome: 'unknown' }),
    );

    // Permanent write -> 502 without audit
    const sPerm = setup({
      detailLines: [makeLine({ packageNumber: 'PKG-1' })],
    });
    sPerm.adapter.unpackPackage.mockRejectedValueOnce(
      httpFailure(400) as never,
    );
    expect(await failure(sPerm.controller.unpack(user, 'o1', {}))).toMatchObject({
      status: 502,
      code: 'CHANNEL_REJECTED_400',
    });
    expect(sPerm.orders.recordChannelStatusWrite).not.toHaveBeenCalled();

    // Transient READ (getOrderDetail) -> 502 (not 504!)
    const sRead = setup();
    sRead.adapter.getOrderDetail.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    expect(await failure(sRead.controller.carriers(user, 'o1'))).toMatchObject({
      status: 502,
      code: 'CHANNEL_TIMEOUT',
    });

    // Audit failure after write is swallowed
    const sAud = setup({
      detailLines: [makeLine({ packageNumber: 'PKG-1' })],
    });
    sAud.orders.recordChannelStatusWrite.mockRejectedValueOnce(
      new Error('db down') as never,
    );
    await expect(sAud.controller.unpack(user, 'o1', {})).resolves.toEqual({
      data: { packageNumber: 'PKG-1' },
    });

    // Budget empty -> 429
    const sRl = setup();
    sRl.limiter.take.mockResolvedValueOnce({ ok: false } as never);
    expect(await failure(sRl.controller.carriers(user, 'o1'))).toMatchObject({
      status: 429,
      code: 'CHANNEL_RATE_LIMITED',
    });
  });
});
