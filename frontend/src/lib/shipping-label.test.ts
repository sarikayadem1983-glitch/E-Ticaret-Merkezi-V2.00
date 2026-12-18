import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShippingLabel } from '@/components/orders/shipping-label';
import { matchBffRoute } from '@/server/bff-routes';
import { canPrintLabel, placeLine, type ShippingLabelData, upperTr } from './shipping-label';
import type { Order } from './types';

const DATA: ShippingLabelData = {
  channel: 'trendyol',
  cargoProvider: 'DHL eCommerce',
  trackingNo: 'PZ00822009437',
  externalOrderNo: '330831071',
  companyName: 'Teknoali',
  customer: { name: 'Test Müşteri', phone: '05550000000' },
  address: { text: 'Örnek Mah. 1. Sok. No:2 <b>', district: 'Melikgazi', city: 'Kayseri' },
  items: [{ name: 'Şarj Cihazı 45W', quantity: 2 }],
};

describe('shipping label (SHP-04)', () => {
  it('upper-cases Turkish letters and builds the place line', () => {
    expect(upperTr('kayseri')).toBe('KAYSERİ');
    expect(upperTr('ışık')).toBe('IŞIK');
    expect(placeLine(DATA.address)).toBe('Melikgazi / KAYSERİ');
    expect(placeLine({ text: 'x', district: null, city: 'izmir' })).toBe('İZMİR');
    expect(placeLine({ text: 'x', district: null, city: null })).toBe('');
  });

  it('renders badge, carrier, barcode, customer, address, item, quantity and footer', () => {
    const html = renderToStaticMarkup(createElement(ShippingLabel, { data: DATA }));
    expect(html).toContain('TRENDYOL');
    expect(html).toContain('GÖNDERİSİ');
    expect(html).toContain('DHL eCommerce');
    expect(html).toContain('Kargo Barkodu');
    expect(html).toContain('330831071');
    expect(html).toContain('<svg');
    expect(html).toContain('PZ00822009437');
    expect(html).toContain('TEST MÜŞTERİ');
    expect(html).toContain('Tel: 05550000000');
    expect(html).toContain('Melikgazi / KAYSERİ');
    expect(html).toContain('Şarj Cihazı 45W');
    expect(html).toContain('Teknoali · 2');
  });

  it('escapes values instead of injecting markup', () => {
    const html = renderToStaticMarkup(createElement(ShippingLabel, { data: DATA }));
    expect(html).toContain('No:2 &lt;b&gt;');
    expect(html).not.toContain('No:2 <b>');
  });

  it('is available only for orders with a tracking number', () => {
    expect(canPrintLabel({ trackingNo: 'X1' } as Order)).toBe(true);
    expect(canPrintLabel({ trackingNo: null } as Order)).toBe(false);
  });

  it('BFF allows only GET orders/:id/shipping-label', () => {
    const id = '5f1c9a3e-6b1d-4c1a-9a3e-0d8f2b7c4e11';
    const m = (method: string, path: string) =>
      matchBffRoute(method, path.split('/'), new URLSearchParams());
    expect(m('GET', `orders/${id}/shipping-label`).ok).toBe(true);
    expect(m('POST', `orders/${id}/shipping-label`).ok).toBe(false);
    expect(m('GET', 'orders/not-a-uuid/shipping-label').ok).toBe(false);
  });
});
