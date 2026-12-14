import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

/** A tiny Trendyol: a two-level category tree and one leaf with attributes. */
const tree = [
  {
    id: 1,
    name: 'Giyim',
    parentId: null,
    subCategories: [{ id: 2, name: 'Tişört', parentId: 1, subCategories: [] }],
  },
];
const attributes = {
  id: 2,
  name: 'Tişört',
  categoryAttributes: [
    {
      attribute: { id: 47, name: 'Renk' },
      categoryId: 2,
      required: true,
      allowCustom: false,
      varianter: true,
      slicer: true,
    },
  ],
};
const values = {
  totalElements: 2,
  totalPages: 1,
  page: 0,
  size: 1000,
  content: [
    { attributeValueId: 10, attributeValueName: 'Kırmızı' },
    { attributeValueId: 11, attributeValueName: 'Mavi' },
  ],
};

describe('INT-TY-01b-2 Trendyol category pull (e2e)', () => {
  let app: INestApplication<App>;
  let fake: Server;
  const run = randomUUID().slice(0, 8);
  const slug = `tyc-${run}`;
  let token: string;
  let base: string;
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
    (await get(`channel-categories/trendyol${query}`).expect(200)).body
      .data as { externalId: string; name: string; isLeaf: boolean }[];

  beforeAll(async () => {
    fake = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0];
      const body = path.endsWith('/product-categories')
        ? tree
        : path.endsWith('/categories/2/attributes')
          ? attributes
          : path.endsWith('/attributes/47/values')
            ? values
            : null;
      res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body ?? {}));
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
    const tax = '0123456789'
      .split('')
      .map((d) => `222333444${d}`)
      .find(isValidVkn)!;
    const companyId = (
      await post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: tax,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id as string;
    const accountId = (
      await post(`companies/${companyId}/channel-accounts`, {
        channel: 'trendyol',
        name: `TY ${run}`,
        credentials: {
          supplierId: '987651',
          apiKey: 'ak-tyc-abcdefgh-1111',
          apiSecret: 'as-tyc-zyxwvuts-2222',
        },
      }).expect(201)
    ).body.data.id as string;
    base = `companies/${companyId}/channel-accounts/${accountId}/trendyol`;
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

  it('pulls the category tree', async () => {
    await post(`${base}/categories-pull`).expect(202);
    const roots = await until(
      () => list(),
      (rows) => rows.length > 0,
    );
    expect(roots).toMatchObject([{ externalId: '1', isLeaf: false }]);
    expect(await list('?parent=1')).toMatchObject([
      { externalId: '2', name: 'Tişört', isLeaf: true },
    ]);
  });

  it('pulls the attributes of one leaf category with their values', async () => {
    await post(`${base}/category-attributes-pull`, { externalId: '2' }).expect(
      202,
    );
    const rows = await until(
      async () =>
        (await get('channel-categories/trendyol/2/attributes').expect(200)).body
          .data.attributes as object[],
      (a) => a.length > 0,
    );
    expect(rows).toMatchObject([
      {
        externalId: '47',
        name: 'Renk',
        required: true,
        variesByVariant: true,
        allowCustom: false,
        allowedValues: [
          { externalId: '10', name: 'Kırmızı' },
          { externalId: '11', name: 'Mavi' },
        ],
      },
    ]);
  });

  it('refuses an unknown category and a malformed id', async () => {
    await post(`${base}/category-attributes-pull`, {
      externalId: '999',
    }).expect(404);
    await post(`${base}/category-attributes-pull`, {
      externalId: '../x',
    }).expect(422);
  });
});
