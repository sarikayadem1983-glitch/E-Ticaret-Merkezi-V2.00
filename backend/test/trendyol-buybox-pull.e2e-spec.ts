import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from './../src/database/prisma.service.js';
import { ExternalRefsRepository } from './../src/sync/external-refs.repository.js';
import { SyncService } from './../src/sync/sync.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import { TRENDYOL_BUYBOX_PULL } from './../src/trendyol/trendyol-buybox.sync.js';
import {
  createTestApp,
  purgeTenants,
  registerOwner,
  seedMember,
} from './helpers.js';

const seenBodies: { path: string; barcodes: string[] }[] = [];
let omitBarcodes = new Set<string>();
let priceOverrides = new Map<string, { order: number; price: number }>();

describe('Trendyol buybox pull (e2e)', () => {
  let app: INestApplication<App>;
  let fake: Server;
  const run = randomUUID().slice(0, 8);
  const slug = `tybb-${run}`;
  const apiKey = 'ak-tybb-secret-1111';
  const apiSecret = 'as-tybb-secret-2222';
  let token: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;
  let base: string;
  const barcodes: string[] = [];
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const bearer = () => ({ Authorization: `Bearer ${token}` });
  const get = (path: string) => http().get(`/api/v1/${path}`).set(bearer());
  const post = (path: string, body: object = {}) =>
    http().post(`/api/v1/${path}`).set(bearer()).send(body);

  const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean) => {
    for (let i = 0; i < 100; i += 1) {
      const value = await read();
      if (ok(value)) return value;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the sync job did not finish');
  };

  const list = async (query = '') =>
    (await get(`channel-buybox${query}`).expect(200)).body as {
      data: Record<string, unknown>[];
      meta: {
        total: number;
        won: number;
        lost: number;
        unknown: number;
        lastCheckedAt: string | null;
      };
    };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const ok =
        req.method === 'POST' &&
        url.pathname.endsWith('/products/buybox-information');
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (!ok) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          barcodes?: string[];
        };
        const reqBarcodes = Array.isArray(body.barcodes) ? body.barcodes : [];
        seenBodies.push({ path: url.pathname, barcodes: reqBarcodes });
        const buyboxInfo = reqBarcodes
          .filter((b) => !omitBarcodes.has(b))
          .map((barcode) => {
            const ov = priceOverrides.get(barcode);
            if (ov) {
              return {
                barcode,
                buyboxOrder: ov.order,
                buyboxPrice: ov.price,
                hasMultipleSeller: true,
              };
            }
            if (barcode.endsWith('-01')) {
              return {
                barcode,
                buyboxOrder: 2,
                buyboxPrice: 185.5,
                secondBuyboxPrice: 190,
                hasMultipleSeller: true,
              };
            }
            if (barcode.endsWith('-02')) {
              return {
                barcode,
                buyboxOrder: 0,
                buyboxPrice: 0,
                hasMultipleSeller: false,
              };
            }
            return {
              barcode,
              buyboxOrder: 1,
              buyboxPrice: 100 + Number(barcode.slice(-2)),
              hasMultipleSeller: false,
            };
          });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ buyboxInfo }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));

    for (const key of [
      'CHANNEL_KEKS',
      'CHANNEL_KEK_ACTIVE',
      'SYNC_LIVE_CALLS',
      'TRENDYOL_API_BASE',
    ]) {
      saved[key] = process.env[key];
    }
    process.env.CHANNEL_KEKS = `e2ec:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2ec';
    process.env.SYNC_LIVE_CALLS = 'true';
    process.env.TRENDYOL_API_BASE = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;

    app = await createTestApp();
    token = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
    tenantId = (await get('auth/me').expect(200)).body.data.tenantId as string;

    const tax = '0123456789'
      .split('')
      .map((d) => `333444555${d}`)
      .find(isValidVkn)!;
    companyId = (
      await post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: tax,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id as string;

    accountId = (
      await post(`companies/${companyId}/channel-accounts`, {
        channel: 'trendyol',
        name: `TY ${run}`,
        credentials: {
          supplierId: '987652',
          apiKey,
          apiSecret,
        },
      }).expect(201)
    ).body.data.id as string;
    base = `companies/${companyId}/channel-accounts/${accountId}/trendyol`;

    // Seed 12 linked variants so the pull must batch into 10 + 2.
    const refs = app.get(ExternalRefsRepository);
    const dummyJobId = randomUUID();
    for (let i = 1; i <= 12; i += 1) {
      const code = String(i).padStart(2, '0');
      const barcode = `TYBB-${run}-${code}`;
      barcodes.push(barcode);
      const product = await post('products', {
        companyId,
        name: `Buybox Ürün ${code}`,
        variants: [
          {
            sku: `SKU-BB-${run}-${code}`,
            barcode,
            prices: [
              { channel: 'trendyol', amount: '200.00', currency: 'TRY' },
            ],
          },
        ],
      }).expect(201);
      const variantId = product.body.data.variants[0].id as string;
      const hashHex = createHash('sha256').update(barcode).digest('hex');
      await TenantContext.run(tenantId, async () => {
        const claimed = await refs.claim({
          channelAccountId: accountId,
          entityType: 'variant',
          externalId: barcode,
          externalUpdatedAt: null,
          payloadHash: hashHex,
          syncJobId: dummyJobId,
        });
        await refs.linkLocal(accountId, claimed.refId, variantId);
      });
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await new Promise((resolve) => fake?.close(resolve));
    await purgeTenants([slug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('batches <= 10 barcodes per request, stores statuses, never leaks credentials, and preserves omitted rows', async () => {
    seenBodies.length = 0;
    omitBarcodes = new Set([barcodes[11]]); // 12th barcode omitted by Trendyol
    priceOverrides = new Map();

    const waitJob = (jobId: string) =>
      until(
        async () => {
          const res = await get(
            `companies/${companyId}/channel-accounts/${accountId}/sync-jobs`,
          ).expect(200);
          return (
            res.body.data as {
              id: string;
              status: string;
              stats: Record<string, number>;
            }[]
          ).find((j) => j.id === jobId);
        },
        (job) => job?.status === 'succeeded' || job?.status === 'failed',
      );

    const startRes = await post(`${base}/buybox-pull`).expect(202);
    expect(JSON.stringify(startRes.body)).not.toContain(apiKey);
    expect(JSON.stringify(startRes.body)).not.toContain(apiSecret);

    const firstJob = await waitJob(startRes.body.data.syncJobId as string);
    expect(firstJob?.status).toBe('succeeded');
    expect(firstJob?.stats).toMatchObject({
      processed: 11,
      created: 11,
      skipped: 1,
    });

    const first = await list('?per_page=50');

    expect(seenBodies).toHaveLength(2);
    for (const req of seenBodies) {
      expect(req.path).toBe(
        '/integration/product/sellers/987652/products/buybox-information',
      );
      expect(req.barcodes.length).toBeGreaterThanOrEqual(1);
      expect(req.barcodes.length).toBeLessThanOrEqual(10);
    }
    expect(seenBodies.flatMap((r) => r.barcodes).sort()).toEqual(
      [...barcodes].sort(),
    );

    expect(first.meta).toMatchObject({
      total: 11,
      lost: 1,
      unknown: 1,
      won: 9,
    });
    expect(first.meta.lastCheckedAt).not.toBeNull();
    expect(JSON.stringify(first)).not.toContain(apiKey);
    expect(JSON.stringify(first)).not.toContain(apiSecret);

    // First row is LOST (barcode -01) with ourPrice from trendyol channel.
    expect(first.data[0]).toMatchObject({
      barcode: barcodes[0],
      status: 'LOST',
      order: 2,
      buyboxPrice: '185.50',
      secondPrice: '190.00',
      ourPrice: '200.00',
    });

    // Second run omits barcode -01 (previously LOST) and updates barcode -03:
    // barcode -01 must keep its previous stored row unchanged.
    const beforeFirstRow = first.data[0];
    omitBarcodes = new Set([barcodes[0], barcodes[11]]);
    priceOverrides = new Map([[barcodes[2], { order: 3, price: 88.0 }]]);

    const sync = app.get(SyncService);
    const secondStart = await TenantContext.run(tenantId, () =>
      sync.startForAccount({
        companyId,
        channelAccountId: accountId,
        kind: TRENDYOL_BUYBOX_PULL,
        payload: {},
        idempotencyKey: `buybox-pull-test-second-${run}`,
      }),
    );

    const secondJob = await waitJob(secondStart.syncJobId);
    expect(secondJob?.status).toBe('succeeded');
    expect(secondJob?.stats).toMatchObject({
      processed: 10,
      updated: 1,
      unchanged: 9,
      skipped: 2,
    });

    const second = await list('?per_page=50');
    expect(second.meta).toMatchObject({
      total: 11,
      lost: 2,
      unknown: 1,
      won: 8,
    });
    const preserved = second.data.find((r) => r.barcode === barcodes[0]);
    expect(preserved).toEqual(beforeFirstRow);

    const jobs = await get(
      `companies/${companyId}/channel-accounts/${accountId}/sync-jobs`,
    ).expect(200);
    expect(JSON.stringify(jobs.body)).not.toContain(apiKey);
    expect(JSON.stringify(jobs.body)).not.toContain(apiSecret);
  });

  it('starts one job per account and minute', async () => {
    // Two calls can straddle a minute boundary once, never twice in a row.
    let same = false;
    for (let i = 0; i < 2 && !same; i += 1) {
      const a = await post(`${base}/buybox-pull`).expect(202);
      const b = await post(`${base}/buybox-pull`).expect(202);
      same =
        b.body.data.duplicate === true &&
        b.body.data.syncJobId === a.body.data.syncJobId;
    }
    expect(same).toBe(true);
  });

  it('linkedPage returns only linked refs of the asked account and type', async () => {
    const other = (
      await post(`companies/${companyId}/channel-accounts`, {
        channel: 'trendyol',
        name: `TY 2 ${run}`,
        credentials: { supplierId: '987653', apiKey, apiSecret },
      }).expect(201)
    ).body.data.id as string;
    const refs = app.get(ExternalRefsRepository);
    await TenantContext.run(tenantId, async () => {
      const claim = (
        channelAccountId: string,
        entityType: 'variant' | 'product',
        externalId: string,
      ) =>
        refs.claim({
          channelAccountId,
          entityType,
          externalId,
          externalUpdatedAt: null,
          payloadHash: createHash('sha256').update(externalId).digest('hex'),
          syncJobId: randomUUID(),
        });
      const mine = await claim(other, 'variant', `OTHER-V-${run}`);
      await refs.linkLocal(other, mine.refId, randomUUID());
      const product = await claim(other, 'product', `OTHER-P-${run}`);
      await refs.linkLocal(other, product.refId, randomUUID());
      await claim(other, 'variant', `OTHER-UNLINKED-${run}`);

      const page = await refs.linkedPage(other, 'variant', null, 50);
      expect(page.map((r) => r.externalId)).toEqual([`OTHER-V-${run}`]);
      const first = await refs.linkedPage(accountId, 'variant', null, 50);
      expect(first.map((r) => r.externalId).sort()).toEqual(
        [...barcodes].sort(),
      );
    });
  });

  it.each([
    ['products:write', ['channels:manage', 'products:read']],
    ['channels:manage', ['products:read', 'products:write']],
  ])('refuses a member without %s (403)', async (missing, permissions) => {
    const suffix = `${missing.replace(':', '-')}-${run}`;
    const email = `tybb-${suffix}@test.local`;
    const userId = await seedMember({
      email,
      name: 'Salt Okunur Kanal',
      passwordHash: await hash('Correct-Horse-9'),
      memberships: [{ tenantId }],
    });
    const prisma: TenantPrismaClient = app.get(PRISMA);
    await TenantContext.run(tenantId, async () => {
      const role = await prisma.role.create({
        data: {
          tenantId,
          name: `tybb-${suffix}`,
          scope: 'company',
          permissions,
        },
      });
      await prisma.userCompanyRole.create({
        data: { tenantId, userId, companyId, roleId: role.id },
      });
    });
    const memberToken = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email, password: 'Correct-Horse-9' })
        .expect(200)
    ).body.data.accessToken as string;

    await http()
      .post(`/api/v1/${base}/buybox-pull`)
      .set({ Authorization: `Bearer ${memberToken}` })
      .send({})
      .expect(403);
  });
});
