import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

interface Line {
  id: string;
  variantId: string;
  quantity: number;
  receivedQuantity: number;
}
interface Order {
  id: string;
  number: number;
  status: string;
  lines: Line[];
}

describe('CRM-03 suppliers and purchase orders (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`crm3-a-${run}`, `crm3-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let companyA: string;
  let companyA2: string;
  let variant: string;
  let variant2: string;
  let foreignVariant: string;
  let warehouse: string;
  let otherWarehouse: string;
  let supplier: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, body: object, token = tokenA) =>
    http().post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const get = (path: string, token = tokenA) =>
    http().get(`/api/v1/${path}`).set(bearer(token));
  const register = async (slug: string) =>
    (
      await registerOwner(app, {
        tenantName: `Mağaza ${slug}`,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;
  const company = async () =>
    (
      await post('companies', {
        legalName: `Firma ${run} ${seq}`,
        taxNumber: uniqueVkn(),
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id as string;
  const product = async (companyId: string, sku: string) =>
    (
      await post('products', {
        companyId,
        name: `Ürün ${sku}`,
        variants: [{ sku }],
      }).expect(201)
    ).body.data.variants[0].id as string;
  const onHand = async (variantId: string) =>
    (
      (
        await get('stock-levels')
          .query({ warehouse_id: warehouse, variant_id: variantId })
          .expect(200)
      ).body.data[0] as { onHand: number } | undefined
    )?.onHand ?? 0;
  const newOrder = async (quantity = 10, quantity2 = 5) =>
    (
      await post('purchasing/orders', {
        supplierId: supplier,
        warehouseId: warehouse,
        lines: [
          { variantId: variant, quantity, unitCost: '12.50' },
          { variantId: variant2, quantity: quantity2 },
        ],
      }).expect(201)
    ).body.data as Order;
  const receive = (
    order: Order,
    quantities: [number, number],
    receiptKey = randomUUID(),
    token = tokenA,
  ) =>
    post(
      `purchasing/orders/${order.id}/receipts`,
      {
        receiptKey,
        lines: order.lines
          .map((l, i) => ({ lineId: l.id, quantity: quantities[i] }))
          .filter((l) => l.quantity > 0),
      },
      token,
    );

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    companyA = await company();
    companyA2 = await company();
    variant = await product(companyA, `PO1-${run}`);
    variant2 = await product(companyA, `PO2-${run}`);
    foreignVariant = await product(companyA2, `PO3-${run}`);
    warehouse = (
      await post('warehouses', { companyId: companyA, name: 'Ana' }).expect(201)
    ).body.data.id as string;
    otherWarehouse = (
      await post('warehouses', { companyId: companyA2, name: 'Diğer' }).expect(201)
    ).body.data.id as string;
    supplier = (
      await post('purchasing/suppliers', {
        companyId: companyA,
        name: 'Toptancı A.Ş.',
        email: 'satis@toptanci.test',
      }).expect(201)
    ).body.data.id as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('keeps suppliers inside the tenant and company', async () => {
    await http().get('/api/v1/purchasing/suppliers').expect(401);
    const mine = (await get('purchasing/suppliers').expect(200)).body.data;
    expect(mine.map((s: { name: string }) => s.name)).toEqual(['Toptancı A.Ş.']);
    expect((await get('purchasing/suppliers', tokenB).expect(200)).body.data).toEqual([]);
    await http()
      .patch(`/api/v1/purchasing/suppliers/${supplier}`)
      .set(bearer(tokenB))
      .send({ name: 'x' })
      .expect(404);
    await post('purchasing/suppliers', { companyId: companyA, name: 'Sızıntı' }, tokenB).expect(404);
  });

  it('rejects a foreign variant, warehouse or tenant and repeated variants', async () => {
    const base = { supplierId: supplier, warehouseId: warehouse };
    await post('purchasing/orders', { ...base, lines: [{ variantId: foreignVariant, quantity: 1 }] }).expect(404);
    await post('purchasing/orders', {
      ...base,
      warehouseId: otherWarehouse,
      lines: [{ variantId: variant, quantity: 1 }],
    }).expect(404);
    await post('purchasing/orders', { ...base, lines: [{ variantId: variant, quantity: 1 }] }, tokenB).expect(404);
    await post('purchasing/orders', {
      ...base,
      lines: [
        { variantId: variant, quantity: 1 },
        { variantId: variant, quantity: 2 },
      ],
    }).expect(422);
  });

  it('receives goods in parts; stock moves once per receipt', async () => {
    const order = await newOrder();
    expect(order.status).toBe('ordered');
    const before = [await onHand(variant), await onHand(variant2)];
    const key = randomUUID();

    const first = (await receive(order, [4, 0], key).expect(200)).body.data as Order;
    expect(first.status).toBe('partially_received');
    expect(await onHand(variant)).toBe(before[0] + 4);

    // Same key, same lines: nothing moves again. Same key, other lines: refused.
    await receive(order, [4, 0], key).expect(200);
    expect(await onHand(variant)).toBe(before[0] + 4);
    await receive(order, [1, 0], key).expect(409);

    // More than what is left: refused, nothing written.
    await receive(order, [7, 1]).expect(409);
    expect(await onHand(variant2)).toBe(before[1]);

    const done = (await receive(order, [6, 5]).expect(200)).body.data as Order;
    expect(done.status).toBe('received');
    expect(await onHand(variant)).toBe(before[0] + 10);
    expect(await onHand(variant2)).toBe(before[1] + 5);
    await receive(order, [1, 0]).expect(409);

    const moves = (await get('stock-movements').query({ variant_id: variant }).expect(200)).body
      .data as { reason: string; referenceType: string; quantity: number }[];
    expect(moves.filter((m) => m.reason === 'purchase').map((m) => m.quantity).sort()).toEqual([4, 6]);
    expect(moves.every((m) => m.referenceType === 'purchase_receipt')).toBe(true);
  });

  it('concurrent receipts never exceed the ordered quantity', async () => {
    const order = await newOrder(10, 1);
    const before = await onHand(variant);
    const statuses = (
      await Promise.all([receive(order, [8, 0]), receive(order, [8, 0]), receive(order, [8, 0])])
    ).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
    expect(await onHand(variant)).toBe(before + 8);
  });

  it('cancels the rest; a cancelled order takes no goods', async () => {
    const order = await newOrder();
    await post(`purchasing/orders/${order.id}/cancel`, {}, tokenB).expect(404);
    const cancelled = (await post(`purchasing/orders/${order.id}/cancel`, {}).expect(200)).body.data;
    expect(cancelled.status).toBe('cancelled');
    await receive(order, [1, 0]).expect(409);
    await get(`purchasing/orders/${order.id}`, tokenB).expect(404);
    const list = (await get('purchasing/orders').expect(200)).body.data as Order[];
    expect(list.map((o) => o.id)).toContain(order.id);
    expect((await get('purchasing/orders', tokenB).expect(200)).body.data).toEqual([]);
  });
});
