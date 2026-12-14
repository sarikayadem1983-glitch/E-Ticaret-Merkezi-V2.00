import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { rewrapAllTenants } from './../src/channels/rewrap-keys.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const K1 = randomBytes(32).toString('base64');
const K2 = randomBytes(32).toString('base64');

describe('KEK rotation across stores (e2e, R-30)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`kek-a-${run}`, `kek-b-${run}`];
  const ids: { channel: string; einvoice: string }[] = [];
  const saved: Record<string, string | undefined> = {};

  const keks = async (
    table: 'channel_accounts' | 'e_invoice_accounts',
    id: string,
  ) => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{ kek_id: string }>(
        `SELECT kek_id FROM ${table} WHERE id = $1`,
        [id],
      );
      return rows[0].kek_id;
    } finally {
      await pool.end();
    }
  };

  // Two stores, several HTTP calls and three app boots: slower than the defaults.
  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE'])
      saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `rot1:${K1},rot2:${K2}`;
    process.env.CHANNEL_KEK_ACTIVE = 'rot1';
    app = await createTestApp();
    let n = 0;
    for (const slug of slugs) {
      const token = (
        await registerOwner(app, {
          tenantName: `Mağaza ${slug}`,
          tenantSlug: slug,
          name: 'Sahip',
          email: `${slug}@test.local`,
          password: 'Correct-Horse-9',
        })
      ).body.data.accessToken as string;
      const post = (url: string, body: object) =>
        request(app.getHttpServer())
          .post(url)
          .set({ Authorization: `Bearer ${token}` })
          .send(body)
          .expect(201);
      const prefix = String((Date.now() + n++) % 1e9).padStart(9, '0');
      const company = (
        await post('/api/v1/companies', {
          legalName: `Firma ${slug}`,
          taxNumber:
            prefix + '0123456789'.split('').find((c) => isValidVkn(prefix + c)),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
      ).body.data.id as string;
      const channel = (
        await post(`/api/v1/companies/${company}/channel-accounts`, {
          channel: 'trendyol',
          name: 'Ana',
          credentials: {
            supplierId: '987654',
            apiKey: 'ak-rot-abcdefgh',
            apiSecret: 'as-rot-zyxwvuts',
          },
        })
      ).body.data.id as string;
      const einvoice = (
        await post(`/api/v1/companies/${company}/e-invoice-accounts`, {
          provider: 'trendyol-efaturam',
          mode: 'test',
          email: `${slug}@efatura.test`,
          password: 'gizli-parola-123',
        })
      ).body.data.id as string;
      ids.push({ channel, einvoice });
    }
  }, 60_000);

  afterAll(async () => {
    await purgeTenants(slugs);
    await app.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('reports a row no configured key can open, then moves every store to the new key', async () => {
    await app.close();
    process.env.CHANNEL_KEK_ACTIVE = 'rot2';
    app = await createTestApp();
    const setKek = async (kek: string) => {
      const pool = ownerPool();
      try {
        await pool.query(
          'UPDATE e_invoice_accounts SET kek_id = $1 WHERE id = $2',
          [kek, ids[0].einvoice],
        );
      } finally {
        await pool.end();
      }
    };
    await setKek('gone');
    const broken = await rewrapAllTenants(app);
    expect(broken.failed).toBeGreaterThanOrEqual(1);
    expect(broken.remaining).toBeGreaterThanOrEqual(1);
    await setKek('rot1');

    const report = await rewrapAllTenants(app);
    expect(report.tenants).toBeGreaterThanOrEqual(2);
    for (const id of ids) {
      expect(await keks('channel_accounts', id.channel)).toBe('rot2');
      expect(await keks('e_invoice_accounts', id.einvoice)).toBe('rot2');
    }
  }, 60_000);
});
