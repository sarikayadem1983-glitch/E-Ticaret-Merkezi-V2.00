import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChannelBuyboxService } from './../src/channel-buybox/channel-buybox.service.js';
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

describe('Channel Buybox API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: TenantPrismaClient;
  let buybox: ChannelBuyboxService;
  const run = randomUUID().slice(0, 8);
  const slugs = [`bb-a-${run}`, `bb-b-${run}`];

  let tokenA: string;
  let tokenB: string;
  let scopedTokenA1: string;
  let noProductReadToken: string;

  let tenantA: string;
  let tenantB: string;
  let companyA1: string;
  let companyA2: string;
  let companyB1: string;
  let accountA1: string;
  let accountA2: string;
  let accountB1: string;

  let varA1Won: string;
  let varA1LostOld: string;
  let varA1LostNew: string;
  let varA1Unknown: string;
  let prodA2Id: string;
  let varA2Won: string;
  let varB1Lost: string;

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

  const createProduct = async (
    token: string,
    companyId: string,
    input: {
      name: string;
      sku: string;
      barcode: string;
      trendyolPrice?: string;
    },
  ) => {
    const res = await http()
      .post('/api/v1/products')
      .set(bearer(token))
      .send({
        companyId,
        name: input.name,
        variants: [
          {
            sku: input.sku,
            barcode: input.barcode,
            ...(input.trendyolPrice
              ? {
                  prices: [
                    {
                      channel: 'trendyol',
                      amount: input.trendyolPrice,
                      currency: 'TRY',
                    },
                  ],
                }
              : {}),
          },
        ],
      })
      .expect(201);
    return {
      productId: res.body.data.id as string,
      variantId: res.body.data.variants[0].id as string,
    };
  };

  const seedAccount = async (
    tenantId: string,
    companyId: string,
    name: string,
  ): Promise<string> => {
    const pool = ownerPool();
    const id = randomUUID();
    try {
      await pool.query(
        `INSERT INTO channel_accounts (
           id, tenant_id, company_id, channel, name,
           credentials_ciphertext, credentials_iv, credentials_tag,
           wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at
         ) VALUES (
           $1, $2, $3, 'trendyol', $4,
           decode('00', 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'),
           decode(repeat('00', 32), 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'),
           'k1', '{}', now()
         )`,
        [id, tenantId, companyId, name],
      );
      return id;
    } finally {
      await pool.end();
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PRISMA);
    buybox = app.get(ChannelBuyboxService);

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

    accountA1 = await seedAccount(tenantA, companyA1, `TY A1 ${run}`);
    accountA2 = await seedAccount(tenantA, companyA2, `TY A2 ${run}`);
    accountB1 = await seedAccount(tenantB, companyB1, `TY B1 ${run}`);

    varA1Won = (
      await createProduct(tokenA, companyA1, {
        name: 'Ürün A1 Kazanan',
        sku: `SKU-A1-W-${run}`,
        barcode: `BC-A1-W-${run}`,
        trendyolPrice: '200.00',
      })
    ).variantId;
    varA1LostOld = (
      await createProduct(tokenA, companyA1, {
        name: 'Ürün A1 Kaybedilen Eski',
        sku: `SKU-A1-LO-${run}`,
        barcode: `BC-A1-LO-${run}`,
        trendyolPrice: '310.50',
      })
    ).variantId;
    varA1LostNew = (
      await createProduct(tokenA, companyA1, {
        name: 'Ürün A1 Kaybedilen Yeni',
        sku: `SKU-A1-LN-${run}`,
        barcode: `BC-A1-LN-${run}`,
        trendyolPrice: '450.00',
      })
    ).variantId;
    varA1Unknown = (
      await createProduct(tokenA, companyA1, {
        name: 'Ürün A1 Bilinmiyor',
        sku: `SKU-A1-U-${run}`,
        barcode: `BC-A1-U-${run}`,
      })
    ).variantId;
    const pA2 = await createProduct(tokenA, companyA2, {
      name: 'Ürün A2 Kazanan',
      sku: `SKU-A2-W-${run}`,
      barcode: `BC-A2-W-${run}`,
      trendyolPrice: '99.90',
    });
    prodA2Id = pA2.productId;
    varA2Won = pA2.variantId;
    varB1Lost = (
      await createProduct(tokenB, companyB1, {
        name: 'Ürün B1 Kaybedilen',
        sku: `SKU-B1-L-${run}`,
        barcode: `BC-B1-L-${run}`,
        trendyolPrice: '500.00',
      })
    ).variantId;

    const passwordHash = await hash(PASSWORD);

    // Company-scoped viewer: products:read on companyA1 only.
    const viewerRoleId = await systemRoleId(tenantA, 'viewer');
    const scopedEmail = `bb-viewer-${run}@test.local`;
    const scopedUserId = await seedMember({
      email: scopedEmail,
      name: 'İzleyici A1',
      passwordHash,
      memberships: [{ tenantId: tenantA }],
    });
    await TenantContext.run(tenantA, () =>
      prisma.userCompanyRole.create({
        data: {
          tenantId: tenantA,
          userId: scopedUserId,
          companyId: companyA1,
          roleId: viewerRoleId,
        },
      }),
    );
    scopedTokenA1 = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: scopedEmail, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    // Member without products:read -> 403.
    const noPermEmail = `bb-noperm-${run}@test.local`;
    const noPermUserId = await seedMember({
      email: noPermEmail,
      name: 'Yetkisiz',
      passwordHash,
      memberships: [{ tenantId: tenantA }],
    });
    await TenantContext.run(tenantA, async () => {
      const role = await prisma.role.create({
        data: {
          tenantId: tenantA,
          name: `bb-no-products-${run}`,
          scope: 'company',
          permissions: ['companies:read'],
        },
      });
      await prisma.userCompanyRole.create({
        data: {
          tenantId: tenantA,
          userId: noPermUserId,
          companyId: companyA1,
          roleId: role.id,
        },
      });
    });
    noProductReadToken = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: noPermEmail, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    const baseTime = Date.parse('2026-12-22T09:00:00.000Z');
    const first = await TenantContext.run(tenantA, () =>
      buybox.upsertMany(
        {
          companyId: companyA1,
          channelAccountId: accountA1,
          channel: 'trendyol',
        },
        [
          {
            variantId: varA1Won,
            barcode: `BC-A1-W-${run}`,
            buyboxOrder: 1,
            buyboxPrice: '200.00',
            secondPrice: '215.00',
            thirdPrice: '220.00',
            hasMultipleSeller: true,
            checkedAt: new Date(baseTime + 5000),
          },
          {
            variantId: varA1LostOld,
            barcode: `BC-A1-LO-${run}`,
            buyboxOrder: 4,
            buyboxPrice: '295.00',
            secondPrice: '300.00',
            thirdPrice: null,
            hasMultipleSeller: true,
            checkedAt: new Date(baseTime + 1000),
          },
          {
            variantId: varA1LostNew,
            barcode: `BC-A1-LN-${run}`,
            buyboxOrder: 2,
            buyboxPrice: '420.00',
            secondPrice: null,
            thirdPrice: null,
            hasMultipleSeller: true,
            checkedAt: new Date(baseTime + 3000),
          },
          {
            variantId: varA1Unknown,
            barcode: `BC-A1-U-${run}`,
            buyboxOrder: null,
            buyboxPrice: null,
            secondPrice: null,
            thirdPrice: null,
            hasMultipleSeller: null,
            checkedAt: new Date(baseTime + 2000),
          },
        ],
      ),
    );
    expect(first).toEqual({ created: 4, updated: 0, unchanged: 0 });

    await TenantContext.run(tenantA, () =>
      buybox.upsertMany(
        {
          companyId: companyA2,
          channelAccountId: accountA2,
          channel: 'trendyol',
        },
        [
          {
            variantId: varA2Won,
            barcode: `BC-A2-W-${run}`,
            buyboxOrder: 1,
            buyboxPrice: '99.90',
            secondPrice: null,
            thirdPrice: null,
            hasMultipleSeller: false,
            checkedAt: new Date(baseTime + 6000),
          },
        ],
      ),
    );

    await TenantContext.run(tenantB, () =>
      buybox.upsertMany(
        {
          companyId: companyB1,
          channelAccountId: accountB1,
          channel: 'trendyol',
        },
        [
          {
            variantId: varB1Lost,
            barcode: `BC-B1-L-${run}`,
            buyboxOrder: 2,
            buyboxPrice: '480.00',
            secondPrice: null,
            thirdPrice: null,
            hasMultipleSeller: true,
            checkedAt: new Date(baseTime + 7000),
          },
        ],
      ),
    );
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('requires authentication and products:read permission (401 / 403)', async () => {
    await http().get('/api/v1/channel-buybox').expect(401);
    await http()
      .get('/api/v1/channel-buybox')
      .set(bearer(noProductReadToken))
      .expect(403);
  });

  it('enforces tenant isolation', async () => {
    const resB = await http()
      .get('/api/v1/channel-buybox')
      .set(bearer(tokenB))
      .expect(200);
    expect(resB.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 1,
      won: 0,
      lost: 1,
      unknown: 0,
      lastCheckedAt: new Date(
        Date.parse('2026-12-22T09:00:00.000Z') + 7000,
      ).toISOString(),
    });
    expect(resB.body.data).toHaveLength(1);
    expect(resB.body.data[0].productName).toBe('Ürün B1 Kaybedilen');

    const cross = await http()
      .get('/api/v1/channel-buybox')
      .query({ company_id: companyA1 })
      .set(bearer(tokenB))
      .expect(200);
    expect(cross.body).toEqual({
      data: [],
      meta: {
        page: 1,
        per_page: 20,
        total: 0,
        won: 0,
        lost: 0,
        unknown: 0,
        lastCheckedAt: null,
      },
    });
  });

  it('scopes company-level users to authorized companies only', async () => {
    const res = await http()
      .get('/api/v1/channel-buybox')
      .set(bearer(scopedTokenA1))
      .expect(200);
    expect(res.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 4,
      won: 1,
      lost: 2,
      unknown: 1,
      lastCheckedAt: new Date(
        Date.parse('2026-12-22T09:00:00.000Z') + 5000,
      ).toISOString(),
    });
    expect(
      (res.body.data as { companyId: string }[]).every(
        (r) => r.companyId === companyA1,
      ),
    ).toBe(true);

    const forbidden = await http()
      .get('/api/v1/channel-buybox')
      .query({ company_id: companyA2 })
      .set(bearer(scopedTokenA1))
      .expect(200);
    expect(forbidden.body.data).toEqual([]);
    expect(forbidden.body.meta).toMatchObject({
      total: 0,
      won: 0,
      lost: 0,
      unknown: 0,
      lastCheckedAt: null,
    });
  });

  it('orders LOST, UNKNOWN, WON then checkedAt desc and paginates consistently with counts', async () => {
    const p1 = await http()
      .get('/api/v1/channel-buybox')
      .query({ page: 1, per_page: 2 })
      .set(bearer(tokenA))
      .expect(200);
    const p2 = await http()
      .get('/api/v1/channel-buybox')
      .query({ page: 2, per_page: 2 })
      .set(bearer(tokenA))
      .expect(200);
    const p3 = await http()
      .get('/api/v1/channel-buybox')
      .query({ page: 3, per_page: 2 })
      .set(bearer(tokenA))
      .expect(200);

    const expectedCounts = {
      total: 5,
      won: 2,
      lost: 2,
      unknown: 1,
      lastCheckedAt: new Date(
        Date.parse('2026-12-22T09:00:00.000Z') + 6000,
      ).toISOString(),
    };
    expect(p1.body.meta).toMatchObject({
      page: 1,
      per_page: 2,
      ...expectedCounts,
    });
    expect(p2.body.meta).toMatchObject({
      page: 2,
      per_page: 2,
      ...expectedCounts,
    });
    expect(p3.body.meta).toMatchObject({
      page: 3,
      per_page: 2,
      ...expectedCounts,
    });

    const orderedNames = [
      ...p1.body.data,
      ...p2.body.data,
      ...p3.body.data,
    ].map((r: { productName: string }) => r.productName);
    expect(orderedNames).toEqual([
      'Ürün A1 Kaybedilen Yeni', // LOST, +3000
      'Ürün A1 Kaybedilen Eski', // LOST, +1000
      'Ürün A1 Bilinmiyor', // UNKNOWN, +2000
      'Ürün A2 Kazanan', // WON, +6000
      'Ürün A1 Kazanan', // WON, +5000
    ]);
  });

  it('filters by status while keeping counts independent, returns exact fields and validates query', async () => {
    const won = await http()
      .get('/api/v1/channel-buybox')
      .query({ status: 'WON', company_id: companyA1 })
      .set(bearer(tokenA))
      .expect(200);
    expect(won.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 1,
      won: 1,
      lost: 2,
      unknown: 1,
      lastCheckedAt: new Date(
        Date.parse('2026-12-22T09:00:00.000Z') + 5000,
      ).toISOString(),
    });
    const row = won.body.data[0] as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual([
      'barcode',
      'buyboxPrice',
      'channel',
      'checkedAt',
      'companyId',
      'hasMultipleSeller',
      'id',
      'order',
      'ourPrice',
      'productName',
      'secondPrice',
      'sku',
      'status',
      'thirdPrice',
      'variantId',
    ]);
    expect(row).toMatchObject({
      channel: 'trendyol',
      companyId: companyA1,
      variantId: varA1Won,
      sku: `SKU-A1-W-${run}`,
      productName: 'Ürün A1 Kazanan',
      barcode: `BC-A1-W-${run}`,
      status: 'WON',
      order: 1,
      buyboxPrice: '200.00',
      secondPrice: '215.00',
      thirdPrice: '220.00',
      hasMultipleSeller: true,
      ourPrice: '200.00',
    });

    const unk = await http()
      .get('/api/v1/channel-buybox')
      .query({ status: 'UNKNOWN', company_id: companyA1 })
      .set(bearer(tokenA))
      .expect(200);
    expect(unk.body.data[0]).toMatchObject({
      status: 'UNKNOWN',
      order: null,
      buyboxPrice: null,
      ourPrice: null,
    });

    await http()
      .get('/api/v1/channel-buybox')
      .query({ status: '', company_id: '' })
      .set(bearer(tokenA))
      .expect(200);
    for (const bad of [
      { status: 'RISKY' },
      { company_id: 'not-a-uuid' },
      { page: 0 },
      { per_page: 101 },
    ]) {
      await http()
        .get('/api/v1/channel-buybox')
        .query(bad)
        .set(bearer(tokenA))
        .expect(422);
    }
  });

  it('excludes inactive/deleted accounts and deleted variants/products from rows and counts', async () => {
    const queryA2 = async () =>
      (
        await http()
          .get('/api/v1/channel-buybox')
          .query({ company_id: companyA2 })
          .set(bearer(tokenA))
          .expect(200)
      ).body as {
        data: unknown[];
        meta: { total: number; won: number; lastCheckedAt: string | null };
      };
    expect((await queryA2()).meta.total).toBe(1);

    const pool = ownerPool();
    try {
      for (const set of [
        'is_active = false, deleted_at = NULL',
        'is_active = true, deleted_at = now()',
      ]) {
        await pool.query(`UPDATE channel_accounts SET ${set} WHERE id = $1`, [
          accountA2,
        ]);
        const r = await queryA2();
        expect(r.data).toEqual([]);
        expect(r.meta).toMatchObject({
          total: 0,
          won: 0,
          lastCheckedAt: null,
        });
      }
      await pool.query(
        'UPDATE channel_accounts SET is_active = true, deleted_at = NULL WHERE id = $1',
        [accountA2],
      );

      // Soft-deleted variant is excluded.
      await pool.query(
        'UPDATE product_variants SET deleted_at = now() WHERE id = $1',
        [varA2Won],
      );
      expect((await queryA2()).meta).toMatchObject({ total: 0, won: 0 });
      await pool.query(
        'UPDATE product_variants SET deleted_at = NULL WHERE id = $1',
        [varA2Won],
      );

      // Soft-deleted product is excluded.
      await pool.query('UPDATE products SET deleted_at = now() WHERE id = $1', [
        prodA2Id,
      ]);
      expect((await queryA2()).meta).toMatchObject({ total: 0, won: 0 });
    } finally {
      await pool.query(
        'UPDATE channel_accounts SET is_active = true, deleted_at = NULL WHERE id = $1',
        [accountA2],
      );
      await pool.query(
        'UPDATE product_variants SET deleted_at = NULL WHERE id = $1',
        [varA2Won],
      );
      await pool.query('UPDATE products SET deleted_at = NULL WHERE id = $1', [
        prodA2Id,
      ]);
      await pool.end();
    }
  });

  it('upsertMany is idempotent and updates existing rows without creating duplicates', async () => {
    const baseTime = Date.parse('2026-12-22T09:00:00.000Z');
    const owner = {
      companyId: companyA1,
      channelAccountId: accountA1,
      channel: 'trendyol',
    };
    const item = {
      variantId: varA1Won,
      barcode: `BC-A1-W-${run}`,
      buyboxOrder: 1,
      buyboxPrice: '200.00',
      secondPrice: '215.00',
      thirdPrice: '220.00',
      hasMultipleSeller: true,
      checkedAt: new Date(baseTime + 5000),
    };

    const repeat = await TenantContext.run(tenantA, () =>
      buybox.upsertMany(owner, [item]),
    );
    expect(repeat).toEqual({ created: 0, updated: 0, unchanged: 1 });

    // Changed order & price -> updated, total stays 4 (no duplicate).
    const changed = await TenantContext.run(tenantA, () =>
      buybox.upsertMany(owner, [
        {
          ...item,
          buyboxOrder: 2,
          buyboxPrice: '190.00',
          checkedAt: new Date(baseTime + 9000),
        },
      ]),
    );
    expect(changed).toEqual({ created: 0, updated: 1, unchanged: 0 });

    const after = await http()
      .get('/api/v1/channel-buybox')
      .query({ company_id: companyA1 })
      .set(bearer(tokenA))
      .expect(200);
    expect(after.body.meta).toMatchObject({
      total: 4,
      won: 0,
      lost: 3,
      unknown: 1,
    });

    // Restore original values.
    await TenantContext.run(tenantA, () => buybox.upsertMany(owner, [item]));
  });
});
