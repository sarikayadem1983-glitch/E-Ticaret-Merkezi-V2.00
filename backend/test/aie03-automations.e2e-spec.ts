import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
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

interface Suggestion {
  id: string;
  ruleId: string;
  variantId: string;
  sku: string | null;
  channel: string;
  listAmount: string;
  currentAmount: string | null;
  proposedAmount: string;
  stockAvailable: number;
  status: string;
}

describe('AIE-03 rule based price automations (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`aie3-a-${run}`, `aie3-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let viewer: string;
  let company: string;
  let company2: string;
  let warehouse: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, body: object = {}, token = tokenA) =>
    http().post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const patch = (path: string, body: object, token = tokenA) =>
    http().patch(`/api/v1/${path}`).set(bearer(token)).send(body);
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

  const newCompany = async () =>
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

  /** A product with one variant: list price and `stock` units (null = no movement). */
  async function item(stock: number | null, list: string | null = '100.00') {
    const product = (
      await post('products', {
        companyId: company,
        name: `Ürün ${seq}`,
        variants: [{ sku: `AIE3-${run}-${seq++}` }],
      }).expect(201)
    ).body.data as { id: string; variants: { id: string }[] };
    const it = { productId: product.id, variantId: product.variants[0].id };
    if (list !== null) await price(it, 'list', list);
    if (stock !== null) {
      await move(it.variantId, stock === 0 ? 1 : stock);
      if (stock === 0) await move(it.variantId, -1, 'adjustment');
    }
    return it;
  }
  const price = (
    it: { productId: string; variantId: string },
    channel: string,
    amount: string,
  ) =>
    http()
      .put(`/api/v1/products/${it.productId}/variants/${it.variantId}/prices/${channel}`)
      .set(bearer(tokenA))
      .send({ amount, currency: 'TRY' })
      .expect(200);
  const move = (variantId: string, quantity: number, reason = 'opening') =>
    post('stock-movements', { warehouseId: warehouse, variantId, quantity, reason }).expect(201);
  const channelPrice = async (
    it: { productId: string; variantId: string },
    channel = 'trendyol',
  ) => {
    const product = (await get(`products/${it.productId}`).expect(200)).body.data;
    const variant = product.variants.find((v: { id: string }) => v.id === it.variantId);
    return (
      (variant.prices as { channel: string; amount: string }[]).find((p) => p.channel === channel)
        ?.amount ?? null
    );
  };
  const rule = async (over: object = {}) =>
    (
      await post('automations/rules', {
        companyId: company,
        name: `Kural ${seq++}`,
        channel: 'trendyol',
        stockOperator: 'lte',
        stockThreshold: 5,
        percent: '10',
        ...over,
      }).expect(201)
    ).body.data.id as string;
  const evaluate = async (ruleId: string) =>
    (await post(`automations/rules/${ruleId}/evaluate`).expect(200)).body.data as {
      created: number;
      skipped: Record<string, number>;
    };
  const suggestions = async (status = 'pending', token = tokenA) =>
    (await get(`automations/suggestions?company_id=${company}&status=${status}`, token).expect(200))
      .body.data as Suggestion[];
  const off = (ruleId: string) =>
    patch(`automations/rules/${ruleId}`, { isActive: false }).expect(200);
  const suggestionFor = async (ruleId: string, variantId: string) => {
    const found = (await suggestions()).find((s) => s.ruleId === ruleId && s.variantId === variantId);
    if (!found) throw new Error('no suggestion');
    return found;
  };
  const audits = async (module: string, entityId: string) => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{ action: string; actor_user_id: string; after: Record<string, unknown> }>(
        `SELECT action, actor_user_id, after FROM audit_logs
         WHERE tenant_id = $1 AND module = $2 AND entity_id = $3 ORDER BY created_at`,
        [claims(tokenA).tid, module, entityId],
      );
      return rows;
    } finally {
      await pool.end();
    }
  };
  const priceAudits = async (variantId: string) => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query(
        `SELECT actor_user_id FROM audit_logs
         WHERE tenant_id = $1 AND entity_type = 'VariantPrice'
           AND after->>'variantId' = $2 AND after->>'channel' = 'trendyol'`,
        [claims(tokenA).tid, variantId],
      );
      return rows as { actor_user_id: string }[];
    } finally {
      await pool.end();
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    company = await newCompany();
    company2 = await newCompany();
    warehouse = (await post('warehouses', { companyId: company, name: 'Ana', isDefault: true }).expect(201))
      .body.data.id as string;

    const tenantId = claims(tokenA).tid;
    const email = `aie3-viewer-${run}@test.local`;
    const pool = ownerPool();
    const { rows } = await pool.query<{ hash: string }>(
      'SELECT password_hash AS hash FROM users WHERE email = $1',
      [`${slugs[0]}@test.local`],
    );
    const userId = await seedMember({
      email,
      name: 'İzleyici',
      passwordHash: rows[0].hash,
      memberships: [{ tenantId }],
      lastTenantId: tenantId,
    });
    await pool.query(
      `INSERT INTO user_company_roles (tenant_id, user_id, company_id, role_id)
       SELECT $1, $2, $3, id FROM roles WHERE tenant_id = $1 AND key = 'viewer'`,
      [tenantId, userId, company],
    );
    await pool.end();
    viewer = (await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200))
      .body.data.accessToken as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('validates rules: bounded percent, no list channel', async () => {
    const base = { companyId: company, name: 'x', channel: 'trendyol', stockOperator: 'lte', stockThreshold: 1, percent: '10' };
    for (const bad of [
      { percent: '-51' },
      { percent: '100.01' },
      { percent: 10 },
      { percent: '1.234' },
      { channel: 'list' },
      { channel: 'Bad Channel' },
      { stockThreshold: -1 },
      { stockThreshold: 1.5 },
      { stockOperator: 'eq' },
      { name: '  ' },
    ]) {
      await post('automations/rules', { ...base, ...bad }).expect(422);
    }
  });

  it('suggests without changing anything, applies only on approval, audits the apply', async () => {
    const low = await item(3);
    const high = await item(50);
    const unknown = await item(null);
    const noList = await item(2, null);
    const ruleId = await rule();
    expect((await audits('automations', ruleId)).map((a) => a.action)).toEqual(['CREATE']);

    const result = await evaluate(ruleId);
    expect(result.created).toBe(1);
    expect(result.skipped).toMatchObject({ notMatched: 1, noStock: 1, noListPrice: 1 });
    const s = await suggestionFor(ruleId, low.variantId);
    expect(s).toMatchObject({ channel: 'trendyol', listAmount: '100.00', currentAmount: null, proposedAmount: '110.00', stockAvailable: 3 });
    for (const it of [low, high, unknown, noList]) expect(await channelPrice(it)).toBeNull();

    const done = (await post(`automations/suggestions/${s.id}/approve`).expect(200)).body.data as Suggestion;
    expect(done.status).toBe('applied');
    expect(await channelPrice(low)).toBe('110.00');
    expect(await channelPrice(low, 'list')).toBe('100.00');

    // Second approval: same answer, nothing written again.
    await post(`automations/suggestions/${s.id}/approve`).expect(200);
    const actor = claims(tokenA).sub;
    expect(await priceAudits(low.variantId)).toEqual([{ actor_user_id: actor }]);
    const applied = await audits('automations', s.id);
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ action: 'UPDATE', actor_user_id: actor, after: { status: 'applied' } });
    await post(`automations/suggestions/${s.id}/reject`).expect(409);

    // Re-evaluating does not compound: the price already is what the rule wants.
    expect((await evaluate(ruleId)).skipped.unchanged).toBeGreaterThanOrEqual(1);
    await off(ruleId);
  });

  it('applies once under concurrent approvals', async () => {
    const it_ = await item(1);
    const ruleId = await rule({ stockThreshold: 1, percent: '-10' });
    await evaluate(ruleId);
    const s = await suggestionFor(ruleId, it_.variantId);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(`automations/suggestions/${s.id}/approve`)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await channelPrice(it_)).toBe('90.00');
    expect(await priceAudits(it_.variantId)).toHaveLength(1);
    expect(await audits('automations', s.id)).toHaveLength(1);
    await off(ruleId);
  });

  it('refuses stale suggestions and leaves the price alone', async () => {
    const changedChannel = await item(2);
    const changedList = await item(2);
    const changedStock = await item(2);
    const ruleId = await rule({ stockThreshold: 2 });
    await evaluate(ruleId);
    const a = await suggestionFor(ruleId, changedChannel.variantId);
    const b = await suggestionFor(ruleId, changedList.variantId);
    const c = await suggestionFor(ruleId, changedStock.variantId);

    await price(changedChannel, 'trendyol', '105.00');
    await price(changedList, 'list', '120.00');
    await move(changedStock.variantId, 40, 'adjustment');

    for (const s of [a, b, c]) {
      const res = await post(`automations/suggestions/${s.id}/approve`).expect(409);
      expect(res.body.error?.code ?? res.body.code).toBe('SUGGESTION_STALE');
      const again = await post(`automations/suggestions/${s.id}/approve`).expect(409);
      expect(again.body.error?.code ?? again.body.code).toBe('SUGGESTION_NOT_PENDING');
    }
    expect(await channelPrice(changedChannel)).toBe('105.00');
    expect(await channelPrice(changedList)).toBeNull();
    expect(await channelPrice(changedStock)).toBeNull();
    expect((await suggestions('stale')).map((s) => s.id)).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
    await off(ruleId);
  });

  it('refuses suggestions of a switched-off rule and supersedes old ones on re-evaluation', async () => {
    const it_ = await item(0);
    const ruleId = await rule({ stockThreshold: 0 });
    await evaluate(ruleId);
    const first = await suggestionFor(ruleId, it_.variantId);
    await evaluate(ruleId);
    const second = await suggestionFor(ruleId, it_.variantId);
    expect(second.id).not.toBe(first.id);
    await post(`automations/suggestions/${first.id}/approve`).expect(409);
    await off(ruleId);
    await post(`automations/suggestions/${second.id}/approve`).expect(409);
    await post(`automations/rules/${ruleId}/evaluate`).expect(409);
    expect(await channelPrice(it_)).toBeNull();
  });

  it('leaves a variant to the first active rule, not to a switched-off one', async () => {
    const it_ = await item(2);
    const first = await rule({ stockThreshold: 2 });
    const second = await rule({ stockThreshold: 2, percent: '20' });
    await evaluate(first);
    expect((await evaluate(second)).skipped.duplicate).toBeGreaterThanOrEqual(1);
    await off(first);
    await evaluate(second);
    expect((await suggestionFor(second, it_.variantId)).proposedAmount).toBe('120.00');
    await off(second);
  });

  it('keeps one pending suggestion per variant when evaluations race', async () => {
    const it_ = await item(4);
    const ruleId = await rule({ stockThreshold: 4 });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => post(`automations/rules/${ruleId}/evaluate`)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(
      (await suggestions()).filter((s) => s.ruleId === ruleId && s.variantId === it_.variantId),
    ).toHaveLength(1);
    await off(ruleId);
  });

  it('does not propose a price far from the current channel price', async () => {
    const it_ = await item(1);
    await price(it_, 'trendyol', '20.00');
    const ruleId = await rule({ stockThreshold: 1 });
    expect((await evaluate(ruleId)).skipped.guard).toBeGreaterThanOrEqual(1);
    expect((await suggestions()).filter((s) => s.variantId === it_.variantId && s.ruleId === ruleId)).toEqual([]);
    await off(ruleId);
  });

  it('rejects without applying', async () => {
    const it_ = await item(1);
    const ruleId = await rule({ stockThreshold: 1 });
    await evaluate(ruleId);
    const s = await suggestionFor(ruleId, it_.variantId);
    await post(`automations/suggestions/${s.id}/reject`).expect(200);
    await post(`automations/suggestions/${s.id}/reject`).expect(200);
    await post(`automations/suggestions/${s.id}/approve`).expect(409);
    expect(await channelPrice(it_)).toBeNull();
    expect(await audits('automations', s.id)).toHaveLength(1);
    await off(ruleId);
  });

  it('needs a warehouse to evaluate', async () => {
    const ruleId = await rule({ companyId: company2 });
    await post(`automations/rules/${ruleId}/evaluate`).expect(409);
  });

  it('enforces roles and tenant isolation', async () => {
    const it_ = await item(1);
    const ruleId = await rule({ stockThreshold: 1 });
    await evaluate(ruleId);
    const s = await suggestionFor(ruleId, it_.variantId);

    await http().get(`/api/v1/automations/rules?company_id=${company}`).expect(401);
    // Viewer reads its own company only and changes nothing.
    await get(`automations/rules?company_id=${company}`, viewer).expect(200);
    expect((await suggestions('pending', viewer)).length).toBeGreaterThan(0);
    expect((await get(`automations/rules?company_id=${company2}`, viewer).expect(200)).body.data).toEqual([]);
    await post(`automations/suggestions/${s.id}/approve`, {}, viewer).expect(403);
    await post(`automations/suggestions/${s.id}/reject`, {}, viewer).expect(403);
    await post(`automations/rules/${ruleId}/evaluate`, {}, viewer).expect(403);
    await patch(`automations/rules/${ruleId}`, { isActive: false }, viewer).expect(403);
    await post('automations/rules', { companyId: company, name: 'x', channel: 'trendyol', stockOperator: 'lte', stockThreshold: 1, percent: '1' }, viewer).expect(403);

    // Another tenant sees nothing and can do nothing.
    expect((await get(`automations/rules?company_id=${company}`, tokenB).expect(200)).body.data).toEqual([]);
    expect(await suggestions('pending', tokenB)).toEqual([]);
    await post(`automations/suggestions/${s.id}/approve`, {}, tokenB).expect(404);
    await post(`automations/suggestions/${s.id}/reject`, {}, tokenB).expect(404);
    await post(`automations/rules/${ruleId}/evaluate`, {}, tokenB).expect(404);
    await patch(`automations/rules/${ruleId}`, { isActive: false }, tokenB).expect(404);
    await post('automations/rules', { companyId: company, name: 'x', channel: 'trendyol', stockOperator: 'lte', stockThreshold: 1, percent: '1' }, tokenB).expect(404);
    expect(await channelPrice(it_)).toBeNull();
  });
});
