import { describe, expect, it } from 'vitest';
import {
  assertSafeInvoiceLink,
  HepsiburadaInvoiceLinkSender,
  InvoiceLinkError,
  TrendyolInvoiceLinkSender,
} from './invoice-link-sender.js';

function fakeFetch(status: number, body: string = '{}') {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn: typeof fetch = async (input, init = {}) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return new Response(body, { status });
  };
  return { fn, calls };
}

describe('EFT-04 InvoiceLinkSender adapters', () => {
  it('validates safe public HTTPS invoice links and blocks HTTP/private/credentials URLs', () => {
    expect(assertSafeInvoiceLink('https://cdn.pazarvision.com.tr/fatura/123.pdf')).toBe(
      'https://cdn.pazarvision.com.tr/fatura/123.pdf',
    );
    for (const bad of [
      'http://cdn.pazarvision.com.tr/fatura.pdf',
      'https://localhost/fatura.pdf',
      'https://127.0.0.1/fatura.pdf',
      'https://192.168.1.5/fatura.pdf',
      'https://user:pass@cdn.pazarvision.com.tr/f.pdf',
      'https://cdn.pazarvision.com.tr:8443/f.pdf',
      'not-a-url',
    ]) {
      expect(() => assertSafeInvoiceLink(bad)).toThrow(InvoiceLinkError);
    }
  });

  it('refuses live calls when allowLive is false (fail-closed)', async () => {
    const m = fakeFetch(200);
    const ty = new TrendyolInvoiceLinkSender({ allowLive: false, fetchImpl: m.fn });
    await expect(
      ty.send({
        invoiceLink: 'https://cdn.pazarvision.com.tr/inv.pdf',
        shipmentPackageId: '123456789',
        invoiceNumber: 'EARS2026000000001',
        invoiceDate: new Date('2026-12-10T10:00:00Z'),
        credentials: { supplierId: '100', apiKey: 'k', apiSecret: 's' },
      }),
    ).rejects.toThrow(/kapalı/);
    expect(m.calls).toHaveLength(0);
  });

  it('sends Trendyol invoice link with invoiceNumber and treats 409 as idempotent alreadyLinked', async () => {
    const okMock = fakeFetch(201);
    const ty = new TrendyolInvoiceLinkSender({ allowLive: true, fetchImpl: okMock.fn });
    const res = await ty.send({
      invoiceLink: 'https://cdn.pazarvision.com.tr/inv.pdf',
      shipmentPackageId: '987654321',
      invoiceNumber: 'E262026000000001',
      invoiceDate: new Date('2026-12-10T10:00:00Z'),
      credentials: { supplierId: '4242', apiKey: 'ak', apiSecret: 'as' },
    });
    expect(res).toEqual({
      channel: 'trendyol',
      shipmentPackageId: '987654321',
      alreadyLinked: false,
    });
    expect(okMock.calls[0].url).toBe(
      'https://apigw.trendyol.com/integration/sellers/4242/seller-invoice-links',
    );
    const rawBody = typeof okMock.calls[0].init.body === 'string' ? okMock.calls[0].init.body : '{}';
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    expect(body.shipmentPackageId).toBe(987654321);
    expect(body.invoiceNumber).toBe('E262026000000001');

    const dupMock = fakeFetch(409, '{"message":"already exists"}');
    const tyDup = new TrendyolInvoiceLinkSender({ allowLive: true, fetchImpl: dupMock.fn });
    const dupRes = await tyDup.send({
      invoiceLink: 'https://cdn.pazarvision.com.tr/inv.pdf',
      shipmentPackageId: '987654321',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-10T10:00:00Z'),
      credentials: { supplierId: '4242', apiKey: 'ak', apiSecret: 'as' },
    });
    expect(dupRes.alreadyLinked).toBe(true);
  });

  it('sends Hepsiburada invoice link and treats 409 as idempotent alreadyLinked', async () => {
    const okMock = fakeFetch(200);
    const hb = new HepsiburadaInvoiceLinkSender({ allowLive: true, fetchImpl: okMock.fn });
    const res = await hb.send({
      invoiceLink: 'https://cdn.pazarvision.com.tr/hb-inv.pdf',
      shipmentPackageId: 'HB-PKG-77',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-10T10:00:00Z'),
      credentials: { merchantId: 'M-100', username: 'hb_user', password: 'hb_password' },
    });
    expect(res).toEqual({
      channel: 'hepsiburada',
      shipmentPackageId: 'HB-PKG-77',
      alreadyLinked: false,
    });
    expect(okMock.calls[0].url).toBe(
      'https://oms-external.hepsiburada.com/packages/merchantid/M-100/packagenumber/HB-PKG-77/invoice',
    );

    const dupMock = fakeFetch(409, 'Fatura zaten mevcut');
    const hbDup = new HepsiburadaInvoiceLinkSender({ allowLive: true, fetchImpl: dupMock.fn });
    const dupRes = await hbDup.send({
      invoiceLink: 'https://cdn.pazarvision.com.tr/hb-inv.pdf',
      shipmentPackageId: 'HB-PKG-77',
      invoiceNumber: null,
      invoiceDate: new Date('2026-12-10T10:00:00Z'),
      credentials: { merchantId: 'M-100', username: 'hb_user', password: 'hb_password' },
    });
    expect(dupRes.alreadyLinked).toBe(true);
  });
});
