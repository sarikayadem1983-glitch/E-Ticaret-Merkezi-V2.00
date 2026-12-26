import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from './../src/database/prisma.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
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

describe('Rule Engine Apply & Clear Rule Flag (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: TenantPrismaClient;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ra-a-${run}`, `ra-b-${run}`];

  let tokenA: string;
  let tokenB: string;
  let opsTokenA1: string;
  let viewerTokenA1: string;

  let tenantA: string;
  let tenantB: string;
  let companyA1: string;
  let companyA2: string;
  let companyB1: string;
  let variantA1: string;
  let variantA2: string;
  let variantB1: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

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

  const createCompany = async (token: string, label: string) =>
    (
      await http()
        .post('/api/v1/companies')
        .set(bearer(token))
        .send({
          legalName: `Firma ${label} ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

  const createVariant = async (token: string, companyId: string, sku: string) =>
    (
      await http()
        .post('/api/v1/products')
        .set(bearer(token))
        .send({
          companyId,
          name: `Ürün ${sku}`,
          vatRate: '20',
          variants: [{ sku }],
        })
        .expect(201)
    ).body.data.variants[0].id as string;

  const createOrder = async (
    token: string,
    companyId: string,
    variantId: string,
    unitPrice = '100.00',
  ) =>
    (
      await http()
        .post('/api/v1/orders')
        .set(bearer(token))
        .send({
          companyId,
          currency: 'TRY',
          items: [{ variantId, quantity: 1, unitPrice }],
        })
        .expect(201)
    ).body.data.id as string;

  const setOrderCols = async (
    orderId: string,
    cols: {
      profitMargin?: string | null;
      netProfit?: string | null;
      exceptionType?: string | null;
      exceptionNote?: string | null;
    },
  ) => {
    const pool = ownerPool();
    try {
      await pool.query(
        `UPDATE orders
         SET profit_margin = COALESCE($2::numeric, profit_margin),
             net_profit = COALESCE($3::numeric, net_profit),
             exception_type = $4,
             exception_note = $5
         WHERE id = $1`,
        [
          orderId,
          cols.profitMargin ?? null,
          cols.netProfit ?? null,
          cols.exceptionType ?? null,
          cols.exceptionNote ?? null,
        ],
      );
    } finally {
      await pool.end();
    }
  };

  const readOrder = async (orderId: string) => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{
        status: string;
        total: string;
        exception_type: string | null;
        exception_note: string | null;
      }>(
        'SELECT status, total::text, exception_type, exception_note FROM orders WHERE id = $1',
        [orderId],
      );
      return rows[0];
    } finally {
      await pool.end();
    }
  };

  const readHold = async (orderId: string) => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{
        at: Date | null;
        note: string | null;
      }>(
        'SELECT invoice_hold_at AS at, invoice_hold_note AS note FROM orders WHERE id = $1',
        [orderId],
      );
      expect(rows[0].at === null).toBe(rows[0].note === null);
      return rows[0].note;
    } finally {
      await pool.end();
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PRISMA);

    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    tenantA = (
      await http().get('/api/v1/auth/me').set(bearer(tokenA)).expect(200)
    ).body.data.tenantId as string;
    tenantB = (
      await http().get('/api/v1/auth/me').set(bearer(tokenB)).expect(200)
    ).body.data.tenantId as string;

    companyA1 = await createCompany(tokenA, 'A1');
    companyA2 = await createCompany(tokenA, 'A2');
    companyB1 = await createCompany(tokenB, 'B1');

    variantA1 = await createVariant(tokenA, companyA1, `RA-A1-${run}`);
    variantA2 = await createVariant(tokenA, companyA2, `RA-A2-${run}`);
    variantB1 = await createVariant(tokenB, companyB1, `RA-B1-${run}`);

    const passwordHash = await hash(PASSWORD);

    // Company-level operations member on companyA1 only (orders:write on companyA1, not tenant-wide).
    const opsRoleId = await systemRoleId(tenantA, 'operations');
    const opsEmail = `ra-ops-${run}@test.local`;
    const opsUserId = await seedMember({
      email: opsEmail,
      name: 'Operasyon A1',
      passwordHash,
      memberships: [{ tenantId: tenantA }],
    });
    await TenantContext.run(tenantA, () =>
      prisma.userCompanyRole.create({
        data: {
          tenantId: tenantA,
          userId: opsUserId,
          companyId: companyA1,
          roleId: opsRoleId,
        },
      }),
    );
    opsTokenA1 = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: opsEmail, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    // Company-level viewer on companyA1 only (orders:read, no orders:write).
    const viewerRoleId = await systemRoleId(tenantA, 'viewer');
    const viewerEmail = `ra-viewer-${run}@test.local`;
    const viewerUserId = await seedMember({
      email: viewerEmail,
      name: 'İzleyici A1',
      passwordHash,
      memberships: [{ tenantId: tenantA }],
    });
    await TenantContext.run(tenantA, () =>
      prisma.userCompanyRole.create({
        data: {
          tenantId: tenantA,
          userId: viewerUserId,
          companyId: companyA1,
          roleId: viewerRoleId,
        },
      }),
    );
    viewerTokenA1 = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: viewerEmail, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{ id: string }>(
        'SELECT id FROM tenants WHERE slug = ANY($1)',
        [slugs],
      );
      const ids = rows.map((r) => r.id);
      if (ids.length > 0) {
        await pool.query(
          'DELETE FROM rule_engine_logs WHERE tenant_id = ANY($1)',
          [ids],
        );
        await pool.query(
          'DELETE FROM rule_engine_rules WHERE tenant_id = ANY($1)',
          [ids],
        );
      }
    } finally {
      await pool.end();
    }
    await purgeTenants(slugs);
  });

  it('rejects unauthenticated requests with 401', async () => {
    await http().post('/api/v1/rules/apply').expect(401);
    await http()
      .post(`/api/v1/orders/${randomUUID()}/clear-rule-flag`)
      .expect(401);
  });

  it('rejects company-level members with 403 on apply and enforces company orders:write on clear-rule-flag', async () => {
    const opsApply = await http()
      .post('/api/v1/rules/apply')
      .set(bearer(opsTokenA1))
      .expect(403);
    expect(opsApply.body.error.code).toBe('FORBIDDEN');

    await http()
      .post('/api/v1/rules/apply')
      .set(bearer(viewerTokenA1))
      .expect(403);

    const orderA1 = await createOrder(tokenA, companyA1, variantA1);
    const orderA2 = await createOrder(tokenA, companyA2, variantA2);
    await setOrderCols(orderA1, {
      profitMargin: '50.00',
      netProfit: '50.00',
      exceptionType: 'RULE_FLAG',
      exceptionNote: 'Geçici işaret',
    });
    await setOrderCols(orderA2, {
      profitMargin: '50.00',
      netProfit: '50.00',
      exceptionType: 'RULE_FLAG',
      exceptionNote: 'A2 işaret',
    });

    // Viewer lacks orders:write -> 403.
    await http()
      .post(`/api/v1/orders/${orderA1}/clear-rule-flag`)
      .set(bearer(viewerTokenA1))
      .expect(403);

    // The live carrier change needs orders:write on the order's own company.
    for (const [orderId, token, status] of [
      [orderA1, viewerTokenA1, 403],
      [orderA2, opsTokenA1, 404],
      [orderA1, tokenB, 404],
    ] as const) {
      await http()
        .post(`/api/v1/orders/${orderId}/channel-carrier`)
        .set(bearer(token))
        .send({ carrier: 'YKMP' })
        .expect(status);
    }

    // Company-level ops on A1 has no role on A2 -> 404.
    await http()
      .post(`/api/v1/orders/${orderA2}/clear-rule-flag`)
      .set(bearer(opsTokenA1))
      .expect(404);

    // Company-level ops on A1 CAN clear RULE_FLAG on A1.
    const cleared = await http()
      .post(`/api/v1/orders/${orderA1}/clear-rule-flag`)
      .set(bearer(opsTokenA1))
      .expect(200);
    expect(cleared.body.data).toEqual({ id: orderA1, cleared: true });

    // Clean A2 flag so later tests start from a known state.
    await http()
      .post(`/api/v1/orders/${orderA2}/clear-rule-flag`)
      .set(bearer(tokenA))
      .expect(200);
  });

  it('does not apply inactive rules', async () => {
    const inactiveOrder = await createOrder(tokenA, companyA1, variantA1);
    await setOrderCols(inactiveOrder, {
      profitMargin: '50.00',
      netProfit: '50.00',
      exceptionType: null,
      exceptionNote: null,
    });

    const createdRule = await http()
      .post('/api/v1/rules')
      .set(bearer(tokenA))
      .send({
        name: 'Pasif Kural',
        category: 'ORDER',
        isActive: false,
        priority: 1,
        conditions: [{ field: 'order_total', operator: '>', value: 0 }],
        actions: [{ type: 'FLAG_EXCEPTION', note: 'Pasif uygulanmamalı' }],
      })
      .expect(201);

    const res = await http()
      .post('/api/v1/rules/apply')
      .set(bearer(tokenA))
      .expect(200);
    expect(res.body.data).toMatchObject({
      rules: 0,
      flagged: 0,
      alreadyFlagged: 0,
      skippedByLog: 0,
      unsupportedActions: 0,
    });
    expect((await readOrder(inactiveOrder)).exception_type).toBeNull();

    await http()
      .delete(`/api/v1/rules/${createdRule.body.data.id}`)
      .set(bearer(tokenA))
      .expect(204);
  });

  describe('apply and clear lifecycle', () => {
    let targetOrderA1: string;
    let existingLossOrderA1: string;
    let shippedOrderA1: string;
    let otherCompanyOrderA2: string;
    let tenantBOrder: string;
    let activeRuleId: string;

    beforeAll(async () => {
      targetOrderA1 = await createOrder(tokenA, companyA1, variantA1, '100.00');
      await setOrderCols(targetOrderA1, {
        profitMargin: '4.00',
        netProfit: '10.00',
        exceptionType: null,
        exceptionNote: null,
      });

      existingLossOrderA1 = await createOrder(
        tokenA,
        companyA1,
        variantA1,
        '100.00',
      );
      await setOrderCols(existingLossOrderA1, {
        profitMargin: '-5.00',
        netProfit: '-15.00',
        exceptionType: 'LOSS_ORDER',
        exceptionNote: 'Net kâr sıfırın altında',
      });

      shippedOrderA1 = await createOrder(
        tokenA,
        companyA1,
        variantA1,
        '100.00',
      );
      await http()
        .post(`/api/v1/orders/${shippedOrderA1}/status`)
        .set(bearer(tokenA))
        .send({ status: 'shipped' })
        .expect(200);
      await setOrderCols(shippedOrderA1, {
        profitMargin: '2.00',
        netProfit: '5.00',
        exceptionType: null,
        exceptionNote: null,
      });

      otherCompanyOrderA2 = await createOrder(
        tokenA,
        companyA2,
        variantA2,
        '100.00',
      );
      await setOrderCols(otherCompanyOrderA2, {
        profitMargin: '3.00',
        netProfit: '6.00',
        exceptionType: null,
        exceptionNote: null,
      });

      tenantBOrder = await createOrder(tokenB, companyB1, variantB1, '100.00');
      await setOrderCols(tenantBOrder, {
        profitMargin: '1.00',
        netProfit: '2.00',
        exceptionType: null,
        exceptionNote: null,
      });

      const ruleRes = await http()
        .post('/api/v1/rules')
        .set(bearer(tokenA))
        .send({
          name: 'Düşük Marj Uyarısı',
          category: 'FINANCE',
          companyId: companyA1,
          isActive: true,
          priority: 1,
          conditions: [{ field: 'profit_margin', operator: '<', value: 10 }],
          actions: [
            { type: 'HOLD_INVOICE' },
            { type: 'FLAG_EXCEPTION', note: 'Düşük marj uyarısı' },
          ],
        })
        .expect(201);
      activeRuleId = ruleRes.body.data.id as string;
    }, 60_000);

    it('flags matching unshipped order, writes log and audit, keeps existing/shipped/other-company/other-tenant untouched', async () => {
      const res = await http()
        .post('/api/v1/rules/apply')
        .set(bearer(tokenA))
        .expect(200);

      expect(res.body.data).toMatchObject({
        rules: 1,
        flagged: 1,
        alreadyFlagged: 1,
        skippedByLog: 0,
        // Hold is independent of the exception flag: both matching orders are held.
        held: 2,
        unsupportedActions: 0,
      });
      expect(await readHold(targetOrderA1)).toBe('Düşük Marj Uyarısı');
      expect(await readHold(existingLossOrderA1)).toBe('Düşük Marj Uyarısı');
      for (const id of [shippedOrderA1, otherCompanyOrderA2, tenantBOrder])
        expect(await readHold(id)).toBeNull();

      // Flagged order: RULE_FLAG + note, status and total untouched.
      expect(await readOrder(targetOrderA1)).toEqual({
        status: 'created',
        total: '100.00',
        exception_type: 'RULE_FLAG',
        exception_note: 'Düşük marj uyarısı',
      });

      // Existing exception not overwritten.
      expect(await readOrder(existingLossOrderA1)).toMatchObject({
        exception_type: 'LOSS_ORDER',
        exception_note: 'Net kâr sıfırın altında',
      });

      // Shipped order not flagged.
      expect((await readOrder(shippedOrderA1)).exception_type).toBeNull();

      // Different company order not matched by company-scoped rule.
      expect((await readOrder(otherCompanyOrderA2)).exception_type).toBeNull();

      // Tenant isolation: Tenant B order untouched.
      expect((await readOrder(tenantBOrder)).exception_type).toBeNull();

      // Exception queue lists LOSS_ORDER ahead of RULE_FLAG.
      const queue = await http()
        .get('/api/v1/orders/exceptions')
        .set(bearer(tokenA))
        .expect(200);
      const ids = (queue.body.data as { id: string }[]).map((r) => r.id);
      expect(ids).toEqual([existingLossOrderA1, targetOrderA1]);
      expect(queue.body.data[1]).toMatchObject({
        id: targetOrderA1,
        exceptionType: 'RULE_FLAG',
        exceptionNote: 'Düşük marj uyarısı',
      });

      // rule_engine_logs written in Tenant A only.
      const pool = ownerPool();
      try {
        const logsA = await pool.query<{
          rule_id: string;
          entity_type: string;
          entity_id: string;
          action_taken: string;
          is_dry_run: boolean;
        }>(
          'SELECT rule_id, entity_type, entity_id, action_taken, is_dry_run FROM rule_engine_logs WHERE tenant_id = $1',
          [tenantA],
        );
        const log = (entity_id: string, action_taken: string) => ({
          rule_id: activeRuleId,
          entity_type: 'ORDER',
          entity_id,
          action_taken,
          is_dry_run: false,
        });
        expect(logsA.rows).toHaveLength(3);
        expect(logsA.rows).toEqual(
          expect.arrayContaining([
            log(targetOrderA1, 'FLAG_EXCEPTION: Düşük marj uyarısı'),
            log(targetOrderA1, 'HOLD_INVOICE: Düşük Marj Uyarısı'),
            log(existingLossOrderA1, 'HOLD_INVOICE: Düşük Marj Uyarısı'),
          ]),
        );
        const logsB = await pool.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM rule_engine_logs WHERE tenant_id = $1',
          [tenantB],
        );
        expect(logsB.rows[0].n).toBe(0);
      } finally {
        await pool.end();
      }

      // Audit record written for the rule-engine apply.
      const audit = await http()
        .get('/api/v1/audit-logs')
        .query({ module: 'rule-engine', entity_id: targetOrderA1 })
        .set(bearer(tokenA))
        .expect(200);
      expect(
        (
          audit.body.data as {
            action: string;
            entityType: string;
            after: { exceptionType?: string; ruleId?: string } | null;
          }[]
        ).some(
          (a) =>
            a.action === 'UPDATE' &&
            a.entityType === 'Order' &&
            a.after?.exceptionType === 'RULE_FLAG' &&
            a.after?.ruleId === activeRuleId,
        ),
      ).toBe(true);
    });

    it('returns flagged: 0 on a second apply call and writes no duplicate log', async () => {
      const res = await http()
        .post('/api/v1/rules/apply')
        .set(bearer(tokenA))
        .expect(200);
      expect(res.body.data).toMatchObject({
        flagged: 0,
        skippedByLog: 0,
        alreadyFlagged: 2,
        held: 0,
      });

      const pool = ownerPool();
      try {
        const { rows } = await pool.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM rule_engine_logs WHERE tenant_id = $1',
          [tenantA],
        );
        expect(rows[0].n).toBe(3);
      } finally {
        await pool.end();
      }
    });

    it('releases an invoice hold once, only for writers of the company, and apply does not hold it again', async () => {
      const release = (id: string, token: string) =>
        http()
          .post(`/api/v1/orders/${id}/release-invoice-hold`)
          .set(bearer(token));
      await http()
        .post(`/api/v1/orders/${targetOrderA1}/release-invoice-hold`)
        .expect(401);
      await release(targetOrderA1, tokenB).expect(404);
      await release(targetOrderA1, viewerTokenA1).expect(403);
      await release(otherCompanyOrderA2, tokenA).expect(404);
      expect(await readHold(targetOrderA1)).toBe('Düşük Marj Uyarısı');

      const res = await release(targetOrderA1, opsTokenA1).expect(200);
      expect(res.body.data).toEqual({ id: targetOrderA1, released: true });
      expect(await readHold(targetOrderA1)).toBeNull();
      await release(targetOrderA1, tokenA).expect(404);
      // The exception flag is a separate mark and stays.
      expect((await readOrder(targetOrderA1)).exception_type).toBe('RULE_FLAG');

      const again = await http()
        .post('/api/v1/rules/apply')
        .set(bearer(tokenA))
        .expect(200);
      expect(again.body.data.held).toBe(0);
      expect(await readHold(targetOrderA1)).toBeNull();
      expect(await readHold(existingLossOrderA1)).toBe('Düşük Marj Uyarısı');
    });

    it('enforces tenant isolation and refuses clearing non-RULE_FLAG or missing flags with 404', async () => {
      // Cross-tenant clear -> 404, Tenant A flag untouched.
      await http()
        .post(`/api/v1/orders/${targetOrderA1}/clear-rule-flag`)
        .set(bearer(tokenB))
        .expect(404);
      expect((await readOrder(targetOrderA1)).exception_type).toBe('RULE_FLAG');

      // Other exception type (LOSS_ORDER) -> 404 and untouched.
      await http()
        .post(`/api/v1/orders/${existingLossOrderA1}/clear-rule-flag`)
        .set(bearer(tokenA))
        .expect(404);
      expect((await readOrder(existingLossOrderA1)).exception_type).toBe(
        'LOSS_ORDER',
      );

      // Order with no exception -> 404.
      await http()
        .post(`/api/v1/orders/${otherCompanyOrderA2}/clear-rule-flag`)
        .set(bearer(tokenA))
        .expect(404);
    });

    it('clears RULE_FLAG with audit and subsequent apply does not re-flag the cleared order', async () => {
      const clearRes = await http()
        .post(`/api/v1/orders/${targetOrderA1}/clear-rule-flag`)
        .set(bearer(tokenA))
        .expect(200);
      expect(clearRes.body.data).toEqual({ id: targetOrderA1, cleared: true });

      expect(await readOrder(targetOrderA1)).toMatchObject({
        exception_type: null,
        exception_note: null,
      });

      // Audit record for clearing the flag.
      const audit = await http()
        .get('/api/v1/audit-logs')
        .query({ module: 'orders', entity_id: targetOrderA1 })
        .set(bearer(tokenA))
        .expect(200);
      expect(
        (
          audit.body.data as {
            action: string;
            before: { exceptionType?: string } | null;
            after: { exceptionType?: string | null } | null;
          }[]
        ).some(
          (a) =>
            a.action === 'UPDATE' &&
            a.before?.exceptionType === 'RULE_FLAG' &&
            a.after?.exceptionType === null,
        ),
      ).toBe(true);

      // Clearing again returns 404.
      await http()
        .post(`/api/v1/orders/${targetOrderA1}/clear-rule-flag`)
        .set(bearer(tokenA))
        .expect(404);

      // Re-running apply does not restore the cleared flag because of rule_engine_logs.
      const replay = await http()
        .post('/api/v1/rules/apply')
        .set(bearer(tokenA))
        .expect(200);
      expect(replay.body.data).toMatchObject({
        flagged: 0,
        skippedByLog: 1,
      });
      expect((await readOrder(targetOrderA1)).exception_type).toBeNull();
    });

    it('flags once under parallel applies, and no matching rule restores a cleared flag', async () => {
      await http()
        .post('/api/v1/rules')
        .set(bearer(tokenA))
        .send({
          name: 'İkinci Marj Uyarısı',
          category: 'FINANCE',
          companyId: companyA1,
          isActive: true,
          priority: 2,
          conditions: [{ field: 'profit_margin', operator: '<', value: 20 }],
          actions: [{ type: 'FLAG_EXCEPTION', note: 'İkinci uyarı' }],
        })
        .expect(201);
      const orderId = await createOrder(tokenA, companyA1, variantA1, '100.00');
      await setOrderCols(orderId, {
        profitMargin: '4.00',
        netProfit: '10.00',
        exceptionType: null,
        exceptionNote: null,
      });
      const applyRules = () =>
        http().post('/api/v1/rules/apply').set(bearer(tokenA)).expect(200);

      await Promise.all([applyRules(), applyRules(), applyRules()]);
      expect(await readOrder(orderId)).toMatchObject({
        exception_type: 'RULE_FLAG',
        exception_note: 'Düşük marj uyarısı',
      });
      const pool = ownerPool();
      try {
        const { rows } = await pool.query<{ action: string; n: number }>(
          "SELECT split_part(action_taken, ':', 1) AS action, count(*)::int AS n FROM rule_engine_logs WHERE entity_id = $1 GROUP BY 1 ORDER BY 1",
          [orderId],
        );
        // Two rules flag, one of them also holds: each logged once despite the parallel runs.
        expect(rows).toEqual([
          { action: 'FLAG_EXCEPTION', n: 2 },
          { action: 'HOLD_INVOICE', n: 1 },
        ]);
      } finally {
        await pool.end();
      }

      await http()
        .post(`/api/v1/orders/${orderId}/clear-rule-flag`)
        .set(bearer(tokenA))
        .expect(200);
      await applyRules();
      expect((await readOrder(orderId)).exception_type).toBeNull();
    });
  });
});
