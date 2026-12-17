import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import { loadStorageConfig } from '../src/storage/storage.config.js';
import {
  STORAGE_CLIENT,
  STORAGE_CONFIG,
  STORAGE_SIGNER,
} from '../src/storage/storage.service.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

describe('IMG-03 Rule based background clean (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`img3-a-${run}`, `img3-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let companyId: string;
  let productId: string;
  let imageId: string;
  let busyProductId: string;

  const objects = new Map<string, Uint8Array>();
  const client = {
    send: (cmd: unknown) => {
      if (cmd instanceof PutObjectCommand) {
        objects.set(cmd.input.Key!, cmd.input.Body as Uint8Array);
      }
      if (cmd instanceof DeleteObjectCommand) {
        objects.delete(cmd.input.Key!);
      }
      if (cmd instanceof GetObjectCommand) {
        const body = objects.get(cmd.input.Key!)!;
        return Promise.resolve({
          Body: { transformToByteArray: () => Promise.resolve(body) },
        });
      }
      return Promise.resolve({});
    },
  };
  const signer = (_c: unknown, cmd: { input: { Key?: string } }) =>
    Promise.resolve(`https://signed.test/${cmd.input.Key}`);

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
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

    const regA = await registerOwner(app, {
      tenantName: slugs[0],
      tenantSlug: slugs[0],
      name: 'Owner A',
      email: `${slugs[0]}@test.local`,
      password: PASSWORD,
    });
    tokenA = regA.body.data.accessToken as string;

    const regB = await registerOwner(app, {
      tenantName: slugs[1],
      tenantSlug: slugs[1],
      name: 'Owner B',
      email: `${slugs[1]}@test.local`,
      password: PASSWORD,
    });
    tokenB = regB.body.data.accessToken as string;

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}4`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'AI Görsel Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const mk = async (sku: string, name: string) =>
      (
        await http()
          .post('/api/v1/products')
          .set(auth())
          .send({
            companyId,
            name,
            variants: [
              { sku, prices: [{ channel: 'list', amount: '99.90', currency: 'TRY' }] },
            ],
          })
          .expect(201)
      ).body.data.id as string;
    productId = await mk(`IMG3-OK-${run}`, 'Düz Zeminli Ürün');
    busyProductId = await mk(`IMG3-BUSY-${run}`, 'Desenli Zeminli Ürün');

    const square = await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#cc2020' },
    })
      .png()
      .toBuffer();
    const flat = await sharp({
      create: { width: 800, height: 800, channels: 3, background: '#9a9a9a' },
    })
      .composite([{ input: square, left: 300, top: 300 }])
      .png()
      .toBuffer();
    const noise = Buffer.alloc(800 * 800 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 73 + (i >> 3) * 31) % 256;
    const busy = await sharp(noise, { raw: { width: 800, height: 800, channels: 3 } })
      .png()
      .toBuffer();

    const up = async (pid: string, body: Buffer) =>
      (
        await http()
          .post(`/api/v1/products/${pid}/images`)
          .set(auth())
          .set('Content-Type', 'application/octet-stream')
          .send(body)
          .expect(201)
      ).body.data.id as string;
    imageId = await up(productId, flat);
    await up(busyProductId, busy);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  const url = () => `/api/v1/companies/${companyId}/ai-upload/background-clean`;
  const count = async (pid: string, token = tokenA) =>
    (
      await http()
        .get(`/api/v1/products/${pid}/images`)
        .set(auth(token))
        .expect(200)
    ).body.data.length as number;

  it('rejects unauthenticated requests', async () => {
    await http().post(url()).send({ productId }).expect(401);
  });

  it('previews without saving anything', async () => {
    const before = await count(productId);
    const res = await http().post(url()).set(auth()).send({ productId }).expect(200);
    expect(res.body.data.status).toBe('ready');
    expect(res.body.data.applied).toBe(false);
    expect(res.body.data.contentType).toBe('image/jpeg');
    const jpg = Buffer.from(res.body.data.previewBase64 as string, 'base64');
    const { data, info } = await sharp(jpg).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(245); // corner is white
    const c = (info.height / 2) * info.width * info.channels + (info.width / 2) * info.channels;
    expect(data[c]).toBeGreaterThan(150); // product stays red
    expect(data[c + 1]).toBeLessThan(90);
    expect(await count(productId)).toBe(before);
  });

  it('apply adds a new image and keeps the original', async () => {
    const before = await count(productId);
    const res = await http()
      .post(url())
      .set(auth())
      .send({ productId, imageId, apply: true })
      .expect(200);
    expect(res.body.data.applied).toBe(true);
    expect(res.body.data.newImageId).toBeTruthy();
    expect(res.body.data.newImageId).not.toBe(imageId);
    expect(await count(productId)).toBe(before + 1);
    const list = (
      await http().get(`/api/v1/products/${productId}/images`).set(auth()).expect(200)
    ).body.data as { id: string }[];
    expect(list.some((i) => i.id === imageId)).toBe(true);
  });

  it('needs a provider for a busy backdrop and writes nothing', async () => {
    const before = await count(busyProductId);
    const res = await http()
      .post(url())
      .set(auth())
      .send({ productId: busyProductId, apply: true })
      .expect(200);
    expect(res.body.data.status).toBe('needs-provider');
    expect(res.body.data.applied).toBe(false);
    expect(await count(busyProductId)).toBe(before);
  });

  it('isolates tenants', async () => {
    await http().post(url()).set(auth(tokenB)).send({ productId }).expect((r) => {
      if (![403, 404].includes(r.status)) throw new Error(`status ${r.status}`);
    });
  });

  it('validates the body', async () => {
    await http().post(url()).set(auth()).send({ productId: 'x' }).expect(422);
  });
});
