import { randomBytes, randomUUID } from 'node:crypto';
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
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  createTestApp,
  purgeTenants,
  registerOwner,
  seedMember,
} from './helpers.js';

/** A tiny Trendyol: one question; the test changes its state between pulls. */
const seen: { path: string; params: URLSearchParams }[] = [];
/** Answers the app wrote to the fake Trendyol. */
const sent: { path: string; body: string }[] = [];
let answer: { text: string; creationDate: number } | null = null;
const askedAt = Date.now() - 3 * 86_400_000;
const questionPage = () => ({
  content: [
    {
      id: 771,
      text: 'Kılıfla şarj eder mi?',
      status: answer ? 'ANSWERED' : 'WAITING_FOR_ANSWER',
      creationDate: askedAt,
      customerId: 5550001,
      userName: 'A** B**',
      productName: 'Kablosuz Şarj',
      productMainId: 'KS-1',
      webUrl: 'https://www.trendyol.com/p-1',
      ...(answer ? { answer } : {}),
    },
  ],
  page: 0,
  size: 50,
  totalElements: 1,
  totalPages: 1,
});

describe('Trendyol questions pull (e2e)', () => {
  let app: INestApplication<App>;
  let fake: Server;
  const run = randomUUID().slice(0, 8);
  const slug = `tyq-${run}`;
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
    (await get(`channel-questions${query}`).expect(200)).body as {
      data: Record<string, unknown>[];
      meta: { total: number; waiting: number };
    };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const ok = url.pathname.endsWith('/questions/filter');
      if (ok) seen.push({ path: url.pathname, params: url.searchParams });
      if (req.method === 'POST' && url.pathname.endsWith('/answers')) {
        let raw = '';
        req.on('data', (c: Buffer) => (raw += c.toString()));
        req.on('end', () => {
          sent.push({ path: url.pathname, body: raw });
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('Cevabınız başarıyla kaydedilmiştir.');
        });
        return;
      }
      const body = ok && req.method === 'GET' ? questionPage() : null;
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
          apiKey: 'ak-tyq-abcdefgh-1111',
          apiSecret: 'as-tyq-zyxwvuts-2222',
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

  it('stores a waiting question, then its answer, without personal data', async () => {
    await post(`${base}/questions-pull`).expect(202);
    const first = await until(
      () => list(),
      (r) => r.data.length > 0,
    );
    expect(first.meta).toMatchObject({ total: 1, waiting: 1 });
    expect(first.data[0]).toMatchObject({
      status: 'WAITING',
      question: 'Kılıfla şarj eder mi?',
      productRef: 'KS-1',
      productUrl: 'https://www.trendyol.com/p-1',
      answer: null,
      askedAt: new Date(askedAt).toISOString(),
    });
    expect(JSON.stringify(first)).not.toMatch(/5550001|A\*\* B\*\*/);
    expect(seen[0].path).toBe(
      '/integration/qna/sellers/987651/questions/filter',
    );
    for (const { params } of seen) {
      const range = Number(params.get('endDate')) - Number(params.get('startDate'));
      expect(range).toBeGreaterThan(0);
      expect(range).toBeLessThanOrEqual(14 * 86_400_000);
      expect(params.get('size')).toBe('50');
    }

    // Answer from the panel: sent once, then stored; a second one is refused.
    const id = first.data[0].id as string;
    expect(first.data[0].channelAccountId).toBe(base.split('/')[3]);
    await post(`${base}/questions/${id}/answer`, { text: 'kısa' }).expect(422);
    await post(`${base}/questions/${randomUUID()}/answer`, {
      text: 'Evet, kılıfla eder.',
    }).expect(404);
    expect(sent).toEqual([]);
    const answered = await post(`${base}/questions/${id}/answer`, {
      text: ' Evet, kılıfla eder. ',
    }).expect(200);
    expect(answered.body.data).toMatchObject({ id, status: 'ANSWERED' });
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe(
      '/integration/qna/sellers/987651/questions/771/answers',
    );
    expect(JSON.parse(sent[0].body)).toEqual({ text: 'Evet, kılıfla eder.' });
    const local = await list();
    expect(local.meta.waiting).toBe(0);
    expect(local.data[0]).toMatchObject({
      status: 'ANSWERED',
      answer: 'Evet, kılıfla eder.',
    });
    const again = await post(`${base}/questions/${id}/answer`, {
      text: 'İkinci yanıt denemesi',
    }).expect(409);
    expect(again.body.error.code).toBe('QUESTION_NOT_WAITING');
    expect(sent).toHaveLength(1);

    answer = { text: 'Evet, eder.', creationDate: askedAt + 60_000 };
    // Another `days` value: the same minute and days would return the same job.
    await post(`${base}/questions-pull`, { days: 7 }).expect(202);
    const second = await until(
      () => list(),
      (r) => r.data[0].answer === 'Evet, eder.',
    );
    expect(second.meta.total).toBe(1);
    expect(second.data[0]).toMatchObject({
      id: first.data[0].id,
      status: 'ANSWERED',
      answer: 'Evet, eder.',
    });
  });

  it('returns the same job for a repeated request and refuses bad days', async () => {
    const a = await post(`${base}/questions-pull`, { days: 9 }).expect(202);
    const b = await post(`${base}/questions-pull`, { days: 9 }).expect(202);
    // The key holds the minute: equal unless the two calls straddle one.
    if (b.body.data.duplicate) {
      expect(b.body.data.syncJobId).toBe(a.body.data.syncJobId);
    }
    for (const days of [0, 61, 1.5, '7']) {
      await post(`${base}/questions-pull`, { days }).expect(422);
    }
  });

  it('refuses a member without orders:write (403)', async () => {
    const email = `tyq-ro-${run}@test.local`;
    const tenantId = (await get('auth/me').expect(200)).body.data
      .tenantId as string;
    const companyId = base.split('/')[1];
    const userId = await seedMember({
      email,
      name: 'Kanal',
      passwordHash: await hash('Correct-Horse-9'),
      memberships: [{ tenantId }],
    });
    const prisma: TenantPrismaClient = app.get(PRISMA);
    await TenantContext.run(tenantId, async () => {
      const role = await prisma.role.create({
        data: {
          tenantId,
          name: `tyq-channels-${run}`,
          scope: 'company',
          permissions: ['channels:manage', 'orders:read'],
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
      .post(`/api/v1/${base}/questions-pull`)
      .set({ Authorization: `Bearer ${memberToken}` })
      .send({})
      .expect(403);
  });
});
