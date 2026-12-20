import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OrdersService } from './orders.service.js';

const ORDER = {
  companyId: 'c1',
  channel: 'trendyol',
  cargoProvider: 'DHL eCommerce',
  trackingNo: 'PZ00822009437',
  externalOrderNo: '330831071',
  customerId: 'cu1',
  items: [{ name: 'Şarj Cihazı 45W', quantity: 2 }],
};
const SHIP = {
  name: 'Test Müşteri',
  phone: '05550000000',
  address: 'Örnek Mah. 1. Sok. No:2',
  district: 'Melikgazi',
  city: 'Kayseri',
};

function setup(
  opts: {
    order?: Partial<typeof ORDER> | null;
    ship?: typeof SHIP | null;
    denyRead?: boolean;
  } = {},
) {
  const order = opts.order === null ? null : { ...ORDER, ...opts.order };
  const prisma = { order: { findFirst: vi.fn(() => Promise.resolve(order)) } };
  const access = {
    assertCompanyPermission: vi.fn(() =>
      opts.denyRead
        ? Promise.reject(new ForbiddenException())
        : Promise.resolve(),
    ),
  };
  const customers = {
    shippingForLabel: vi.fn(() =>
      Promise.resolve(opts.ship === undefined ? SHIP : opts.ship),
    ),
  };
  const companies = {
    namesByIds: vi.fn(() => Promise.resolve(new Map([['c1', 'Teknoali']]))),
  };
  const svc = new OrdersService(
    prisma as never,
    access as never,
    {} as never,
    companies as never,
    {} as never,
    {} as never,
    {} as never,
    customers as never,
  );
  return { svc, customers, access, user: { sub: 'u1' } as never };
}

describe('OrdersService.shippingLabel (SHP-04)', () => {
  it('returns the label data', async () => {
    const t = setup();
    const res = await t.svc.shippingLabel(t.user, 'o1');
    expect(res.data).toEqual({
      channel: 'trendyol',
      cargoProvider: 'DHL eCommerce',
      trackingNo: 'PZ00822009437',
      externalOrderNo: '330831071',
      companyName: 'Teknoali',
      customer: { name: 'Test Müşteri', phone: '05550000000' },
      address: {
        text: 'Örnek Mah. 1. Sok. No:2',
        district: 'Melikgazi',
        city: 'Kayseri',
      },
      items: [{ name: 'Şarj Cihazı 45W', quantity: 2 }],
    });
    expect(t.customers.shippingForLabel).toHaveBeenCalledWith(
      t.user,
      'cu1',
      'o1',
    );
  });

  it('404 for an unknown order; 403 without orders:read, before touching PII', async () => {
    await expect(
      setup({ order: null }).svc.shippingLabel({ sub: 'u1' } as never, 'x'),
    ).rejects.toBeInstanceOf(NotFoundException);
    const t = setup({ denyRead: true });
    await expect(t.svc.shippingLabel(t.user, 'o1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(t.customers.shippingForLabel).not.toHaveBeenCalled();
  });

  it('422 CARGO_TRACKING_MISSING without a tracking number, before touching PII', async () => {
    const t = setup({ order: { trackingNo: null as never } });
    await expect(t.svc.shippingLabel(t.user, 'o1')).rejects.toMatchObject({
      response: { code: 'CARGO_TRACKING_MISSING' },
    });
    expect(t.customers.shippingForLabel).not.toHaveBeenCalled();
  });

  it('422 SHIPPING_ADDRESS_MISSING without a customer or a stored address', async () => {
    const noCustomer = setup({ order: { customerId: null as never } });
    await expect(
      noCustomer.svc.shippingLabel(noCustomer.user, 'o1'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(noCustomer.customers.shippingForLabel).not.toHaveBeenCalled();
    const noAddress = setup({ ship: null });
    await expect(
      noAddress.svc.shippingLabel(noAddress.user, 'o1'),
    ).rejects.toMatchObject({ response: { code: 'SHIPPING_ADDRESS_MISSING' } });
  });
});
