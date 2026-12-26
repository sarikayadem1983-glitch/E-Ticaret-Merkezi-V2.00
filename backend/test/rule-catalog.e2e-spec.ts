import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('Rule engine catalog actions (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`rcat-a-${run}`, `rcat-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let warehouse: string;
  let company: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, body: object = {}, token = tokenA) =>
    http().post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const get = (path: string, token = tokenA) =>
    http().get(`/api/v1/${path}`).set(bearer(token));
  const sql = async <T extends object>(text: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      return (await pool.query<T>(text, params)).rows;
    } finally {
      await pool.end();
    }
  };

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

  const newCompany = async (token: string) =>
    (
      await post(
        'companies',
        {
          legalName: `Firma ${run} ${seq}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        },
        token,
      ).expect(201)
    ).body.data.id as string;

  const item = async (stock: number | null) => {
    const p = (
      await post('products', {
        companyId: company,
        name: `Ürün ${seq}`,
        variants: [{ sku: `RCAT-${run}-${seq++}` }],
      }).expect(201)
    ).body.data as { id: string; name: string; variants: { id: string }[] };
    const it = { id: p.id, name: p.name, variantId: p.variants[0].id };
    await http()
      .put(`/api/v1/products/${it.id}/variants/${it.variantId}/prices/list`)
      .set(bearer(tokenA))
      .send({ amount: '100.00', currency: 'TRY' })
      .expect(200);
    if (stock !== null) await move(it.variantId, stock);
    return it;
  };
  const move = (variantId: string, quantity: number) =>
    post('stock-movements', {
      warehouseId: warehouse,
      variantId,
      quantity,
      reason: 'opening',
    }).expect(201);
  const apply = async (token = tokenA) =>
    (await post('rules/apply', {}, token).expect(200)).body.data as {
      priceSuggestions: number;
      titleSuffixAdded: number;
      titleSuffixRemoved: number;
    };
  const product = async (id: string) =>
    (await get(`products/${id}`).expect(200)).body.data as {
      name: string;
      titleSuffix: string | null;
    };
  const suggestions = (variantId: string) =>
    sql<{ id: string; status: string; proposed: string }>(
      'SELECT id, status, proposed_amount::text AS proposed FROM automation_suggestions WHERE variant_id = $1 ORDER BY created_at, id',
      [variantId],
    );
  const pending = async (variantId: string) =>
    (await suggestions(variantId)).filter((s) => s.status === 'pending');
  const trendyolPrice = async (variantId: string) =>
    (
      await sql<{ amount: string }>(
        "SELECT amount::text FROM variant_prices WHERE variant_id = $1 AND channel = 'trendyol'",
        [variantId],
      )
    )[0]?.amount ?? null;

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    company = await newCompany(tokenA);
    await newCompany(tokenB);
    warehouse = (
      await post('warehouses', {
        companyId: company,
        name: 'Ana',
        isDefault: true,
      }).expect(201)
    ).body.data.id as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('runs the whole life of a low-stock rule without compounding the price', async () => {
    // Safety stock is 2: 5 units publish as 3, 7 units as 5.
    const low = await item(5);
    const edge = await item(7);
    const unknown = await item(null);
    const ruleId = (
      await post('rules', {
        name: 'Kritik stok',
        category: 'CATALOG',
        companyId: company,
        conditions: [{ field: 'atp_stock', operator: '<', value: 5 }],
        actions: [
          { type: 'RAISE_PRICE_PERCENT', value: 10 },
          { type: 'ADD_TITLE_SUFFIX', value: 'Son Ürünler' },
        ],
      }).expect(201)
    ).body.data.id as string;

    // Parallel runs leave one linked automation, one open suggestion and one suffix.
    const runs = await Promise.all([apply(), apply(), apply()]);
    expect(runs.reduce((n, r) => n + r.titleSuffixAdded, 0)).toBe(1);
    expect(
      await sql('SELECT id FROM automation_rules WHERE source_rule_id = $1', [
        ruleId,
      ]),
    ).toHaveLength(1);
    const open = await pending(low.variantId);
    expect(open).toMatchObject([{ proposed: '110.00' }]);
    expect(await trendyolPrice(low.variantId)).toBeNull();
    expect(await product(low.id)).toMatchObject({
      name: low.name,
      titleSuffix: 'Son Ürünler',
    });
    for (const p of [edge, unknown]) {
      expect((await product(p.id)).titleSuffix).toBeNull();
      expect(await suggestions(p.variantId)).toHaveLength(0);
    }

    // Approved once, applied again: still 10 % over the list price, no new suggestion.
    await post(`automations/suggestions/${open[0].id}/approve`).expect(200);
    expect(await trendyolPrice(low.variantId)).toBe('110.00');
    expect(await apply()).toMatchObject({
      priceSuggestions: 0,
      titleSuffixAdded: 0,
      titleSuffixRemoved: 0,
    });
    expect(await pending(low.variantId)).toHaveLength(0);

    // Restocked: the suffix goes away, the product name was never touched.
    await move(low.variantId, 50);
    expect((await apply()).titleSuffixRemoved).toBe(1);
    expect(await product(low.id)).toMatchObject({
      name: low.name,
      titleSuffix: null,
    });

    // Switching the rule off removes what it left behind.
    const other = await item(4);
    expect(await apply()).toMatchObject({
      priceSuggestions: 1,
      titleSuffixAdded: 1,
    });
    await http()
      .patch(`/api/v1/rules/${ruleId}/toggle`)
      .set(bearer(tokenA))
      .expect(200);
    expect((await product(other.id)).titleSuffix).toBeNull();
    expect(await pending(other.variantId)).toHaveLength(0);
  });

  it('offers no cut, ignores partly known stock and cannot be driven from Automations', async () => {
    const dear = await item(3);
    await http()
      .put(
        `/api/v1/products/${dear.id}/variants/${dear.variantId}/prices/trendyol`,
      )
      .set(bearer(tokenA))
      .send({ amount: '150.00', currency: 'TRY' })
      .expect(200);
    const low = await item(3);
    const partial = (
      await post('products', {
        companyId: company,
        name: `Kısmi ${seq}`,
        variants: [
          { sku: `RCAT-${run}-${seq++}` },
          { sku: `RCAT-${run}-${seq++}` },
        ],
      }).expect(201)
    ).body.data as { id: string; variants: { id: string }[] };
    await move(partial.variants[0].id, 1);
    const ruleId = (
      await post('rules', {
        name: 'Silinecek kural',
        category: 'CATALOG',
        companyId: company,
        conditions: [{ field: 'atp_stock', operator: '<=', value: 2 }],
        actions: [
          { type: 'RAISE_PRICE_PERCENT', value: 10 },
          { type: 'ADD_TITLE_SUFFIX', value: 'Az kaldı' },
        ],
      }).expect(201)
    ).body.data.id as string;
    await apply();
    // List 100 + 10 % is below the current 150: a raise rule must not offer 110.
    expect(await suggestions(dear.variantId)).toHaveLength(0);
    expect((await product(partial.id)).titleSuffix).toBeNull();
    expect((await product(low.id)).titleSuffix).toBe('Az kaldı');
    const [open] = await pending(low.variantId);

    const [linked] = await sql<{ id: string }>(
      'SELECT id FROM automation_rules WHERE source_rule_id = $1',
      [ruleId],
    );
    await post(`automations/rules/${linked.id}/evaluate`).expect(409);
    await http()
      .patch(`/api/v1/automations/rules/${linked.id}`)
      .set(bearer(tokenA))
      .send({ isActive: false })
      .expect(409);

    await http()
      .delete(`/api/v1/rules/${ruleId}`)
      .set(bearer(tokenA))
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect((await product(low.id)).titleSuffix).toBeNull();
    await post(`automations/suggestions/${open.id}/approve`).expect(409);
    expect(await trendyolPrice(low.variantId)).toBeNull();

    // Leftovers of a cleanup that failed are swept by the next apply.
    await sql('UPDATE automation_rules SET is_active = true WHERE id = $1', [
      linked.id,
    ]);
    await sql(
      "UPDATE products SET title_suffix = 'Az kaldı', title_suffix_rule_id = $2 WHERE id = $1",
      [low.id, ruleId],
    );
    await apply();
    expect((await product(low.id)).titleSuffix).toBeNull();
    expect(
      await sql('SELECT id FROM automation_rules WHERE id = $1 AND is_active', [
        linked.id,
      ]),
    ).toHaveLength(0);
  });

  it('leaves nothing behind when the rule is switched off during apply', async () => {
    const low = await item(3);
    const ruleId = (
      await post('rules', {
        name: 'Yarış',
        category: 'CATALOG',
        companyId: company,
        conditions: [{ field: 'atp_stock', operator: '<=', value: 2 }],
        actions: [
          { type: 'RAISE_PRICE_PERCENT', value: 10 },
          { type: 'ADD_TITLE_SUFFIX', value: 'Yarış' },
        ],
      }).expect(201)
    ).body.data.id as string;
    // Apply may answer 409 when it loses the race; what it leaves behind is what counts.
    await Promise.all([
      post('rules/apply').then((r) => expect([200, 409]).toContain(r.status)),
      http()
        .patch(`/api/v1/rules/${ruleId}/toggle`)
        .set(bearer(tokenA))
        .expect(200),
    ]);
    expect((await product(low.id)).titleSuffix).toBeNull();
    expect(await pending(low.variantId)).toHaveLength(0);
  });

  it('suggests a carrier once, and a removed suggestion stays removed', async () => {
    const heavy = await item(100);
    await sql('UPDATE product_variants SET desi = 6 WHERE id = $1', [
      heavy.variantId,
    ]);
    const order = async () =>
      (
        await post('orders', {
          companyId: company,
          currency: 'TRY',
          items: [
            { variantId: heavy.variantId, quantity: 2, unitPrice: '100.00' },
          ],
        }).expect(201)
      ).body.data.id as string;
    const trendyol = await order();
    const manual = await order();
    await sql("UPDATE orders SET channel = 'trendyol' WHERE id = $1", [
      trendyol,
    ]);
    const suggested = async (id: string) =>
      (await get(`orders/${id}`).expect(200)).body.data.suggestedCarrier as
        string | null;
    await post('rules', {
      name: 'Ağır desi',
      category: 'SHIPPING',
      companyId: company,
      conditions: [{ field: 'desi', operator: '>', value: 10 }],
      actions: [{ type: 'SET_CARRIER', carrier: 'Yurtiçi Kargo' }],
    }).expect(201);

    await Promise.all([apply(), apply()]);
    expect(await suggested(trendyol)).toBe('YKMP');
    expect(await suggested(manual)).toBeNull();
    expect(
      await sql(
        "SELECT id FROM rule_engine_logs WHERE entity_id = $1 AND action_taken LIKE 'SET_CARRIER%'",
        [trendyol],
      ),
    ).toHaveLength(1);

    // Not a real Trendyol package: refused before any request could leave.
    await post(`orders/${trendyol}/channel-carrier`, {
      carrier: 'YKMP',
    }).expect(422);
    await post(`orders/${trendyol}/clear-suggested-carrier`, {}, tokenB).expect(
      404,
    );
    await post(`orders/${trendyol}/clear-suggested-carrier`).expect(200);
    await post(`orders/${trendyol}/clear-suggested-carrier`).expect(404);
    await apply();
    expect(await suggested(trendyol)).toBeNull();
  });

  it("never touches another tenant's catalog", async () => {
    const mine = await item(3);
    await post(
      'rules',
      {
        name: 'B kuralı',
        category: 'CATALOG',
        conditions: [{ field: 'atp_stock', operator: '<', value: 1000 }],
        actions: [{ type: 'ADD_TITLE_SUFFIX', value: 'B eki' }],
      },
      tokenB,
    ).expect(201);
    expect((await apply(tokenB)).titleSuffixAdded).toBe(0);
    expect((await product(mine.id)).titleSuffix).toBeNull();
  });
});
