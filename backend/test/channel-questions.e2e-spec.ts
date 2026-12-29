import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChannelQuestionsService } from './../src/channel-questions/channel-questions.service.js';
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

describe('Channel Questions API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: TenantPrismaClient;
  let questions: ChannelQuestionsService;
  const run = randomUUID().slice(0, 8);
  const slugs = [`qna-a-${run}`, `qna-b-${run}`];

  let tokenA: string;
  let tokenB: string;
  let scopedTokenA1: string;
  let noOrderReadToken: string;

  let tenantA: string;
  let tenantB: string;
  let companyA1: string;
  let companyA2: string;
  let companyB1: string;
  let accountA1: string;
  let accountA2: string;
  let accountB1: string;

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
    questions = app.get(ChannelQuestionsService);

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

    const passwordHash = await hash(PASSWORD);

    // Company-scoped viewer: orders:read on companyA1 only, no access to companyA2.
    const viewerRoleId = await systemRoleId(tenantA, 'viewer');
    const scopedEmail = `qna-viewer-${run}@test.local`;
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

    // Member without orders:read permission -> 403.
    const noPermEmail = `qna-noperm-${run}@test.local`;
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
          name: `qna-no-orders-${run}`,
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
    noOrderReadToken = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email: noPermEmail, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    // Seed questions across tenants and companies via ChannelQuestionsService.upsertMany.
    const baseTime = Date.parse('2026-12-20T10:00:00.000Z');
    const first = await TenantContext.run(tenantA, () =>
      questions.upsertMany(
        { companyId: companyA1, channelAccountId: accountA1, channel: 'trendyol' },
        [
          {
            externalId: 'q-a1-1',
            status: 'WAITING',
            questionText: 'Soru A1-1 bekleyen?',
            productName: 'Ürün 1',
            productRef: 'REF-1',
            productUrl: 'https://www.trendyol.com/p/1',
            answerText: null,
            askedAt: new Date(baseTime + 4000),
            answeredAt: null,
          },
          {
            externalId: 'q-a1-2',
            status: 'WAITING',
            questionText: 'Soru A1-2 bekleyen?',
            productName: 'Ürün 2',
            productRef: 'REF-2',
            productUrl: 'https://www.trendyol.com/p/2',
            answerText: null,
            askedAt: new Date(baseTime + 3000),
            answeredAt: null,
          },
          {
            externalId: 'q-a1-3',
            status: 'ANSWERED',
            questionText: 'Soru A1-3 yanıtlı?',
            productName: 'Ürün 3',
            productRef: 'REF-3',
            productUrl: null,
            answerText: 'Evet stokta var.',
            askedAt: new Date(baseTime + 2000),
            answeredAt: new Date(baseTime + 2500),
          },
          {
            externalId: 'q-a1-4',
            status: 'REPORTED',
            questionText: 'Soru A1-4 bildirilen?',
            productName: null,
            productRef: null,
            productUrl: null,
            answerText: null,
            askedAt: new Date(baseTime + 1000),
            answeredAt: null,
          },
        ],
      ),
    );
    expect(first).toEqual({ created: 4, updated: 0, unchanged: 0 });

    await TenantContext.run(tenantA, () =>
      questions.upsertMany(
        { companyId: companyA2, channelAccountId: accountA2, channel: 'trendyol' },
        [
          {
            externalId: 'q-a2-1',
            status: 'WAITING',
            questionText: 'Soru A2-1 bekleyen?',
            productName: 'Ürün A2',
            productRef: 'REF-A2',
            productUrl: 'https://trendyol.com/p/a2',
            answerText: null,
            askedAt: new Date(baseTime + 5000),
            answeredAt: null,
          },
          {
            externalId: 'q-a2-2',
            status: 'ANSWERED',
            questionText: 'Soru A2-2 yanıtlı?',
            productName: 'Ürün A2-2',
            productRef: null,
            productUrl: null,
            answerText: 'Yarın kargoda.',
            askedAt: new Date(baseTime + 500),
            answeredAt: new Date(baseTime + 900),
          },
        ],
      ),
    );

    await TenantContext.run(tenantB, () =>
      questions.upsertMany(
        { companyId: companyB1, channelAccountId: accountB1, channel: 'trendyol' },
        [
          {
            externalId: 'q-b1-1',
            status: 'WAITING',
            questionText: 'Tenant B sorusu?',
            productName: 'Ürün B',
            productRef: 'REF-B',
            productUrl: 'https://www.trendyol.com/p/b',
            answerText: null,
            askedAt: new Date(baseTime + 6000),
            answeredAt: null,
          },
        ],
      ),
    );
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('requires authentication and orders:read permission (401 / 403)', async () => {
    await http().get('/api/v1/channel-questions').expect(401);
    await http()
      .get('/api/v1/channel-questions')
      .set(bearer(noOrderReadToken))
      .expect(403);
  });

  it('enforces tenant isolation', async () => {
    const resB = await http()
      .get('/api/v1/channel-questions')
      .set(bearer(tokenB))
      .expect(200);
    expect(resB.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 1,
      waiting: 1,
    });
    expect(resB.body.data).toHaveLength(1);
    expect(resB.body.data[0].question).toBe('Tenant B sorusu?');

    // Requesting tenant A's company id from tenant B returns nothing.
    const cross = await http()
      .get('/api/v1/channel-questions')
      .query({ company_id: companyA1 })
      .set(bearer(tokenB))
      .expect(200);
    expect(cross.body).toEqual({
      data: [],
      meta: { page: 1, per_page: 20, total: 0, waiting: 0 },
    });
  });

  it('scopes company-level users to their authorized companies only', async () => {
    const res = await http()
      .get('/api/v1/channel-questions')
      .set(bearer(scopedTokenA1))
      .expect(200);
    expect(res.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 4,
      waiting: 2,
    });
    expect(
      (res.body.data as { companyId: string }[]).every(
        (q) => q.companyId === companyA1,
      ),
    ).toBe(true);

    // Asking explicitly for an unauthorized company returns empty.
    const forbiddenCompany = await http()
      .get('/api/v1/channel-questions')
      .query({ company_id: companyA2 })
      .set(bearer(scopedTokenA1))
      .expect(200);
    expect(forbiddenCompany.body).toEqual({
      data: [],
      meta: { page: 1, per_page: 20, total: 0, waiting: 0 },
    });
  });

  it('computes waiting independently of status filter and pagination, and returns camelCase fields', async () => {
    const answered = await http()
      .get('/api/v1/channel-questions')
      .query({ status: 'ANSWERED' })
      .set(bearer(tokenA))
      .expect(200);
    expect(answered.body.meta).toEqual({
      page: 1,
      per_page: 20,
      total: 2,
      waiting: 3,
    });
    expect(
      (answered.body.data as { status: string }[]).every(
        (q) => q.status === 'ANSWERED',
      ),
    ).toBe(true);

    const firstItem = answered.body.data[0] as Record<string, unknown>;
    expect(Object.keys(firstItem).sort()).toEqual([
      'answer',
      'answeredAt',
      'askedAt',
      'channel',
      'channelAccountId',
      'companyId',
      'id',
      'productName',
      'productRef',
      'productUrl',
      'question',
      'status',
    ]);
    expect(firstItem).toMatchObject({
      channel: 'trendyol',
      companyId: companyA1,
      status: 'ANSWERED',
      question: 'Soru A1-3 yanıtlı?',
      productName: 'Ürün 3',
      productRef: 'REF-3',
      productUrl: null,
      answer: 'Evet stokta var.',
    });

    // Filtering by company narrows waiting to that company, still ignoring status & page.
    const byCompany = await http()
      .get('/api/v1/channel-questions')
      .query({ company_id: companyA1, status: 'REPORTED', page: 1, per_page: 1 })
      .set(bearer(tokenA))
      .expect(200);
    expect(byCompany.body.meta).toEqual({
      page: 1,
      per_page: 1,
      total: 1,
      waiting: 2,
    });
    expect(byCompany.body.data[0].question).toBe('Soru A1-4 bildirilen?');
  });

  it('orders by askedAt desc and paginates accurately', async () => {
    const p1 = await http()
      .get('/api/v1/channel-questions')
      .query({ page: 1, per_page: 2 })
      .set(bearer(tokenA))
      .expect(200);
    const p2 = await http()
      .get('/api/v1/channel-questions')
      .query({ page: 2, per_page: 2 })
      .set(bearer(tokenA))
      .expect(200);
    expect(p1.body.meta).toEqual({
      page: 1,
      per_page: 2,
      total: 6,
      waiting: 3,
    });
    expect(p2.body.meta).toEqual({
      page: 2,
      per_page: 2,
      total: 6,
      waiting: 3,
    });
    expect((p1.body.data as { question: string }[]).map((q) => q.question)).toEqual([
      'Soru A2-1 bekleyen?',
      'Soru A1-1 bekleyen?',
    ]);
    expect((p2.body.data as { question: string }[]).map((q) => q.question)).toEqual([
      'Soru A1-2 bekleyen?',
      'Soru A1-3 yanıtlı?',
    ]);

    // Empty query parameters are accepted as unfiltered; invalid ones get 422.
    await http()
      .get('/api/v1/channel-questions')
      .query({ status: '', company_id: '' })
      .set(bearer(tokenA))
      .expect(200);
    await http()
      .get('/api/v1/channel-questions')
      .query({ status: 'UNKNOWN' })
      .set(bearer(tokenA))
      .expect(422);
    await http()
      .get('/api/v1/channel-questions')
      .query({ company_id: 'not-a-uuid' })
      .set(bearer(tokenA))
      .expect(422);
    await http()
      .get('/api/v1/channel-questions')
      .query({ page: 0 })
      .set(bearer(tokenA))
      .expect(422);
    await http()
      .get('/api/v1/channel-questions')
      .query({ per_page: 101 })
      .set(bearer(tokenA))
      .expect(422);
  });

  it('upsertMany is idempotent and lets an ANSWERED question return to WAITING', async () => {
    const baseTime = Date.parse('2026-12-20T10:00:00.000Z');
    const owner = {
      companyId: companyA1,
      channelAccountId: accountA1,
      channel: 'trendyol',
    };
    const item = {
      externalId: 'q-a1-3',
      status: 'ANSWERED' as const,
      questionText: 'Soru A1-3 yanıtlı?',
      productName: 'Ürün 3',
      productRef: 'REF-3',
      productUrl: null,
      answerText: 'Evet stokta var.',
      askedAt: new Date(baseTime + 2000),
      answeredAt: new Date(baseTime + 2500),
    };

    // Re-upserting the exact same record produces no duplicate and reports unchanged.
    const repeat = await TenantContext.run(tenantA, () =>
      questions.upsertMany(owner, [item]),
    );
    expect(repeat).toEqual({ created: 0, updated: 0, unchanged: 1 });

    // Trendyol rejects the answer -> status returns to WAITING while keeping prior answer text.
    const reverted = await TenantContext.run(tenantA, () =>
      questions.upsertMany(owner, [{ ...item, status: 'WAITING' }]),
    );
    expect(reverted).toEqual({ created: 0, updated: 1, unchanged: 0 });

    const afterRevert = await http()
      .get('/api/v1/channel-questions')
      .query({ company_id: companyA1 })
      .set(bearer(tokenA))
      .expect(200);
    expect(afterRevert.body.meta.total).toBe(4);
    expect(afterRevert.body.meta.waiting).toBe(3);
    const updatedRow = (
      afterRevert.body.data as { question: string; status: string; answer: string | null }[]
    ).find((q) => q.question === 'Soru A1-3 yanıtlı?');
    expect(updatedRow).toMatchObject({
      status: 'WAITING',
      answer: 'Evet stokta var.',
    });

    // Restore back to ANSWERED.
    const restored = await TenantContext.run(tenantA, () =>
      questions.upsertMany(owner, [item]),
    );
    expect(restored).toEqual({ created: 0, updated: 1, unchanged: 0 });
  });

  it('does not count questions of an inactive or deleted account as waiting', async () => {
    const meta = async (query: object) =>
      (
        await http()
          .get('/api/v1/channel-questions')
          .query({ company_id: companyA2, ...query })
          .set(bearer(tokenA))
          .expect(200)
      ).body.meta as { total: number; waiting: number };
    expect(await meta({ status: 'WAITING' })).toMatchObject({
      total: 1,
      waiting: 1,
    });
    const pool = ownerPool();
    try {
      for (const set of [
        'is_active = false, deleted_at = NULL',
        'is_active = true, deleted_at = now()',
      ]) {
        await pool.query(`UPDATE channel_accounts SET ${set} WHERE id = $1`, [
          accountA2,
        ]);
        expect(await meta({ status: 'WAITING' })).toMatchObject({
          total: 0,
          waiting: 0,
        });
        // The history stays visible without a filter.
        expect(await meta({})).toMatchObject({ total: 2, waiting: 0 });
      }
    } finally {
      await pool.query(
        'UPDATE channel_accounts SET is_active = true, deleted_at = NULL WHERE id = $1',
        [accountA2],
      );
      await pool.end();
    }
  });
});
