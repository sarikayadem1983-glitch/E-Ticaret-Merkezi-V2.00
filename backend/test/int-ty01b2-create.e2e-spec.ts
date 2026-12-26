import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { loadStorageConfig } from './../src/storage/storage.config.js';
import {
  STORAGE_CLIENT,
  STORAGE_CONFIG,
  STORAGE_SIGNER,
} from './../src/storage/storage.service.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const objects = new Map<string, Uint8Array>();
const client = {
  send: (cmd: unknown) => {
    if (cmd instanceof PutObjectCommand) {
      objects.set(cmd.input.Key!, cmd.input.Body as Uint8Array);
    }
    if (cmd instanceof GetObjectCommand) {
      const stored = objects.get(cmd.input.Key!);
      if (!stored) return Promise.reject(new Error('NoSuchKey'));
      return Promise.resolve({
        Body: { transformToByteArray: () => Promise.resolve(stored) },
      });
    }
    return Promise.resolve({});
  },
};
const signer = (_c: unknown, cmd: { input: { Key?: string } }) =>
  Promise.resolve(`https://signed.test/${cmd.input.Key}`);

/** Items Trendyol was asked to create, one array per request. */
const created: Record<string, unknown>[][] = [];

describe('INT-TY-01b-2 Trendyol product create (e2e)', () => {
  let app: INestApplication<App>;
  let fake: Server;
  const run = randomUUID().slice(0, 8);
  const slug = `tyn-${run}`;
  let token: string;
  let companyId: string;
  let base: string;
  let full: string;
  let bare: string;
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const bearer = () => ({ Authorization: `Bearer ${token}` });
  const get = (path: string) => http().get(`/api/v1/${path}`).set(bearer());
  const post = (path: string, body: object = {}) =>
    http().post(`/api/v1/${path}`).set(bearer()).send(body);
  const put = (path: string, body: object) =>
    http().put(`/api/v1/${path}`).set(bearer()).send(body);
  const id = async (r: request.Test) =>
    (await r.expect(201)).body.data.id as string;
  /** Runs a sync job to its end and returns the finished record. */
  const finish = async (r: request.Test) => {
    const { syncJobId } = (await r.expect(202)).body.data as {
      syncJobId: string;
    };
    for (let i = 0; i < 200; i += 1) {
      const rows = (
        await get(base.replace('/trendyol', '/sync-jobs')).expect(200)
      ).body.data as {
        id: string;
        status: string;
        stats: Record<string, number>;
      }[];
      const now = rows.find((j) => j.id === syncJobId)!;
      if (!['queued', 'running'].includes(now.status)) return now;
      await new Promise((res) => setTimeout(res, 100));
    }
    throw new Error('the sync job did not finish');
  };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0];
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        let body: unknown = null;
        if (path.endsWith('/product-categories')) {
          body = [{ id: 2, name: 'Tişört', subCategories: [] }];
        } else if (path.endsWith('/categories/2/attributes')) {
          body = {
            id: 2,
            categoryAttributes: [
              {
                attribute: { id: 47, name: 'Renk' },
                required: true,
                allowCustom: false,
                varianter: true,
              },
            ],
          };
        } else if (path.endsWith('/attributes/47/values')) {
          body = {
            totalPages: 1,
            content: [{ attributeValueId: 10, attributeValueName: 'Kırmızı' }],
          };
        } else if (path.endsWith('/brands/by-name')) {
          body = [{ id: 77, name: 'Marka' }];
        } else if (req.method === 'POST' && path.endsWith('/v2/products')) {
          created.push(
            (
              JSON.parse(Buffer.concat(chunks).toString()) as {
                items: Record<string, unknown>[];
              }
            ).items,
          );
          body = { batchRequestId: 'batch-1' };
        } else if (path.includes('/batch-requests/')) {
          body = {
            status: 'COMPLETED',
            items: [{ status: 'SUCCESS' }],
            failedItemCount: 0,
          };
        }
        res.writeHead(body ? 200 : 404, {
          'content-type': 'application/json',
        });
        res.end(JSON.stringify(body ?? {}));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
    for (const key of [
      'CHANNEL_KEKS',
      'CHANNEL_KEK_ACTIVE',
      'SYNC_LIVE_CALLS',
      'TRENDYOL_API_BASE',
      'PUBLIC_IMAGE_BASE_URL',
      'LISTING_IMAGE_SECRET',
    ]) {
      saved[key] = process.env[key];
    }
    process.env.CHANNEL_KEKS = `e2ec:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2ec';
    process.env.SYNC_LIVE_CALLS = 'true';
    process.env.TRENDYOL_API_BASE = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    process.env.PUBLIC_IMAGE_BASE_URL = 'https://img.test';
    process.env.LISTING_IMAGE_SECRET = randomBytes(32).toString('base64');
    app = await createTestApp(
      {},
      {
        providers: [
          {
            provide: STORAGE_CONFIG,
            useValue: loadStorageConfig({
              STORAGE_BUCKET: 'test',
              STORAGE_ACCESS_KEY: 'x',
              STORAGE_SECRET_KEY: 'y',
            }),
          },
          { provide: STORAGE_CLIENT, useValue: client },
          { provide: STORAGE_SIGNER, useValue: signer },
        ],
      },
    );
    token = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
    const tax = '0123456789'
      .split('')
      .map((d) => `333444555${d}`)
      .find(isValidVkn)!;
    companyId = await id(
      post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: tax,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }),
    );
    const accountId = await id(
      post(`companies/${companyId}/channel-accounts`, {
        channel: 'trendyol',
        name: `TY ${run}`,
        credentials: {
          supplierId: '987652',
          apiKey: 'ak-tyn-abcdefgh-1111',
          apiSecret: 'as-tyn-zyxwvuts-2222',
        },
      }),
    );
    base = `companies/${companyId}/channel-accounts/${accountId}/trendyol`;

    await finish(post(`${base}/categories-pull`));
    await finish(post(`${base}/category-attributes-pull`, { externalId: '2' }));
    const categoryId = await id(
      post('categories', { name: `Tişört ${run}`, slug: `tisort-${run}` }),
    );
    const brandId = await id(post('brands', { name: 'Marka' }));
    const attributeId = await id(post('attributes', { name: `Renk ${run}` }));
    const valueId = (
      await post(`attributes/${attributeId}/values`, {
        value: 'Kırmızı',
      }).expect(201)
    ).body.data.values[0].id as string;
    await put(`categories/${categoryId}/channel-mappings/trendyol`, {
      channelCategoryExternalId: '2',
    }).expect(200);
    const [renk] = (
      await get('channel-categories/trendyol/2/attributes').expect(200)
    ).body.data.attributes as { id: string }[];
    await put(`channel-attributes/${renk.id}/mapping`, { attributeId }).expect(
      200,
    );
    const warehouseId = await id(
      post('warehouses', { companyId, name: 'Depo' }),
    );
    const product = (
      await post('products', {
        companyId,
        name: `Tişört ${run}`,
        description: 'Pamuklu tişört',
        vatRate: '10',
        categoryId,
        brandId,
        status: 'active',
        variants: [
          {
            sku: `T-${run}`,
            barcode: `BR-${run}`,
            desi: '1',
            attributes: [{ attributeId, valueId }],
            prices: [
              { channel: 'trendyol', amount: '199.90', currency: 'TRY' },
            ],
          },
        ],
      }).expect(201)
    ).body.data as { id: string; variants: { id: string }[] };
    full = product.id;
    const variantId = product.variants[0].id;
    await post('stock-movements', {
      warehouseId,
      variantId,
      quantity: 4,
      reason: 'opening',
    }).expect(201);
    await http()
      .post(`/api/v1/products/${full}/images`)
      .set(bearer())
      .set('Content-Type', 'application/octet-stream')
      .send(
        await sharp({
          create: {
            width: 800,
            height: 1200,
            channels: 3,
            background: '#123456',
          },
        })
          .png()
          .toBuffer(),
      )
      .expect(201);
    bare = await id(
      post('products', {
        companyId,
        name: `Eksik ${run}`,
        status: 'active',
        variants: [{ sku: `E-${run}` }],
      }),
    );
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

  it('creates the complete product, skips the incomplete one, serves its image', async () => {
    const job = await finish(
      post(`${base}/products-create`, { productIds: [full, bare] }),
    );
    expect(job.status).toBe('succeeded');
    expect(job.stats).toMatchObject({
      pushSent: 1,
      pushSucceeded: 1,
      skipped: 1,
    });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject([
      {
        barcode: `BR-${run}`,
        brandId: 77,
        categoryId: 2,
        // 4 on hand − 2 safety stock (column default).
        quantity: 2,
        salePrice: 199.9,
        attributes: [{ attributeId: 47, attributeValueIds: [10] }],
      },
    ]);

    const url = (created[0][0].images as { url: string }[])[0].url;
    expect(url.startsWith('https://img.test/api/listing-images/')).toBe(true);
    // The panel forwards this public path to the backend route.
    const path = `/api/v1/public${url.slice('https://img.test/api'.length)}`;
    const image = await http().get(path).expect(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(image.body as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 1800]);
    await http()
      .get(`${path.slice(0, -2)}xx`)
      .expect(404);
  });

  it('does not send the same product twice and cannot be retried', async () => {
    const job = await finish(
      post(`${base}/products-create`, {
        productIds: [full],
      }),
    );
    expect(job.stats).toMatchObject({ recentlySent: 1 });
    expect(created).toHaveLength(1);
    const rows = (
      await get(base.replace('/trendyol', '/sync-jobs')).expect(200)
    ).body.data as { id: string; kind: string }[];
    const done = rows.find((r) => r.kind === 'trendyol.products.create')!;
    const retried = await post(
      `${base.replace('/trendyol', '/sync-jobs')}/${done.id}/retry`,
    ).expect(409);
    expect(JSON.stringify(retried.body)).toContain('SYNC_JOB_');
  });

  it('refuses a bad selection, and sends nothing without a public image address', async () => {
    await post(`${base}/products-create`, { productIds: [] }).expect(422);
    await post(`${base}/products-create`, {
      productIds: [full, full],
    }).expect(422);
    delete process.env.PUBLIC_IMAGE_BASE_URL;
    const job = await finish(
      post(`${base}/products-create`, { productIds: [bare] }),
    );
    expect(job.status).toBe('failed');
    expect(created).toHaveLength(1);
  });
});
