import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UnrecoverableError } from 'bullmq';
import { MAIL_TRANSPORT, type OutgoingMail } from '../src/mail/mail.transport.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { SyncService } from '../src/sync/sync.service.js';
import { TenantContext } from '../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
} from './helpers.js';

const K1 = randomBytes(32).toString('base64');
function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('DSH-03 notification centre (e2e)', () => {
  let app: INestApplication<App>;
  let notifications: NotificationsService;
  let sync: SyncService;
  const run = randomUUID().slice(0, 8);
  const slugs = [`dsh3-a-${run}`, `dsh3-b-${run}`];
  const password = 'Correct-Horse-9';
  const saved: Record<string, string | undefined> = {};
  const sent: OutgoingMail[] = [];
  const mail = { send: async (m: OutgoingMail) => void sent.push(m) };

  let owner: string;
  let ownerB: string;
  let viewer: string;
  let operator: string;
  let tenantA: string;
  let companyA: string;
  let companyA2: string;
  let accountA: string;
  let operatorId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const inbox = async (token: string, query = '') =>
    (await http().get(`/api/v1/notifications${query}`).set(auth(token)).expect(200))
      .body as {
      data: { id: string; type: string; title: string; readAt: string | null }[];
      meta: { unreadCount: number; nextCursor: string | null };
    };
  const asA = <T>(fn: () => Promise<T>) => TenantContext.run(tenantA, fn);
  const publish = (dedupeKey: string, companyId: string | null) =>
    asA(() =>
      notifications.publish({
        type: 'sync.failed',
        companyId,
        title: `Başlık ${dedupeKey}`,
        body: 'Gövde',
        link: '/integrations',
        dedupeKey,
      }),
    );
  const waitFor = async (done: () => Promise<boolean> | boolean) => {
    const end = Date.now() + 20_000;
    while (!(await done())) {
      if (Date.now() > end) throw new Error('timeout');
      await sleep(100);
    }
  };

  async function company(token: string): Promise<string> {
    return (
      await http()
        .post('/api/v1/companies')
        .set(auth(token))
        .send({
          legalName: `Firma ${run} ${seq}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;
  }

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `e2en:${K1}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2en';
    app = await createTestApp({}, { providers: [{ provide: MAIL_TRANSPORT, useValue: mail }] });
    notifications = app.get(NotificationsService);
    sync = app.get(SyncService);

    const register = async (slug: string) =>
      (
        await registerOwner(app, {
          tenantName: slug,
          tenantSlug: slug,
          name: 'Owner',
          email: `${slug}@test.local`,
          password,
        })
      ).body.data.accessToken as string;
    owner = await register(slugs[0]);
    ownerB = await register(slugs[1]);
    tenantA = claims(owner).tid;
    companyA = await company(owner);
    companyA2 = await company(owner);
    accountA = (
      await http()
        .post(`/api/v1/companies/${companyA}/channel-accounts`)
        .set(auth(owner))
        .send({
          channel: 'trendyol',
          name: 'Ana',
          credentials: { supplierId: '1', apiKey: 'k', apiSecret: 's' },
        })
        .expect(201)
    ).body.data.id as string;

    // Members without the permission: a company viewer and an operator.
    const pool = ownerPool();
    const hash = (
      await pool.query<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE email = $1',
        [`${slugs[0]}@test.local`],
      )
    ).rows[0].password_hash;
    const member = async (label: string, role: string) => {
      const email = `${slugs[0]}-${label}@test.local`;
      const id = await seedMember({
        email,
        name: label,
        passwordHash: hash,
        memberships: [{ tenantId: tenantA }],
        lastTenantId: tenantA,
      });
      await pool.query(
        `INSERT INTO user_company_roles (tenant_id, user_id, company_id, role_id)
         VALUES ($1, $2, $3, $4)`,
        [tenantA, id, companyA, await systemRoleId(tenantA, role)],
      );
      const token = (
        await http().post('/api/v1/auth/login').send({ email, password }).expect(200)
      ).body.data.accessToken as string;
      return { id, token };
    };
    viewer = (await member('viewer', 'viewer')).token;
    ({ id: operatorId, token: operator } = await member('operator', 'operations'));
    await pool.end();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await purgeTenants(slugs);
  });

  it('requires a session', async () => {
    await http().get('/api/v1/notifications').expect(401);
    await http().get('/api/v1/notifications/preferences').expect(401);
  });

  it('delivers only to members holding the permission, once per dedupe key', async () => {
    await publish('k1', companyA);
    await publish('k1', companyA);
    expect((await inbox(owner)).data.map((n) => n.title)).toEqual(['Başlık k1']);
    expect((await inbox(viewer)).data).toEqual([]);
    expect((await inbox(operator)).data).toEqual([]);
    expect((await inbox(ownerB)).data).toEqual([]);
  });

  it('marks own notifications read; another tenant or member gets 404', async () => {
    await publish('k2', companyA2);
    const before = await inbox(owner);
    expect(before.meta.unreadCount).toBe(2);
    const id = before.data[0].id;
    await http().post(`/api/v1/notifications/${id}/read`).set(auth(ownerB)).expect(404);
    await http().post(`/api/v1/notifications/${id}/read`).set(auth(viewer)).expect(404);
    await http().post(`/api/v1/notifications/${id}/read`).set(auth(owner)).expect(200);
    expect((await inbox(owner)).meta.unreadCount).toBe(1);
    expect((await inbox(owner, '?unread=true')).data).toHaveLength(1);
    await http().post('/api/v1/notifications/read-all').set(auth(owner)).expect(200);
    expect((await inbox(owner)).meta.unreadCount).toBe(0);
  });

  it('pages with a cursor', async () => {
    const first = await inbox(owner, '?limit=1');
    expect(first.data).toHaveLength(1);
    const second = await inbox(owner, `?limit=1&cursor=${first.meta.nextCursor}`);
    expect(second.data).toHaveLength(1);
    expect(second.data[0].id).not.toBe(first.data[0].id);
    expect(second.meta.nextCursor).toBeNull();
  });

  it('e-mails only members who turned the preference on', async () => {
    const prefs = async () =>
      (await http().get('/api/v1/notifications/preferences').set(auth(owner)).expect(200))
        .body.data as { type: string; email: boolean }[];
    expect(await prefs()).toEqual([expect.objectContaining({ type: 'sync.failed', email: false })]);
    // A type the member cannot receive is neither listed nor settable.
    expect(
      (await http().get('/api/v1/notifications/preferences').set(auth(viewer)).expect(200)).body.data,
    ).toEqual([]);
    await http()
      .put('/api/v1/notifications/preferences')
      .set(auth(viewer))
      .send({ type: 'sync.failed', email: true })
      .expect(404);
    await http()
      .put('/api/v1/notifications/preferences')
      .set(auth(owner))
      .send({ type: 'nope', email: true })
      .expect(422);

    const mine = () => sent.filter((m) => m.to === `${slugs[0]}@test.local` && m.subject.includes('Başlık'));
    await publish('quiet', companyA);
    await sleep(500);
    expect(mine()).toHaveLength(0);

    await http()
      .put('/api/v1/notifications/preferences')
      .set(auth(owner))
      .send({ type: 'sync.failed', email: true })
      .expect(200);
    expect((await prefs())[0].email).toBe(true);
    await publish('loud', companyA);
    await waitFor(() => mine().length === 1);
    expect(mine()[0].subject).toContain('Başlık loud');
  });

  it('hides notifications once the permission is gone', async () => {
    const pool = ownerPool();
    await pool.query(
      `INSERT INTO user_roles (tenant_id, user_id, role_id, updated_at) VALUES ($1, $2, $3, now())`,
      [tenantA, operatorId, await systemRoleId(tenantA, 'admin')],
    );
    await publish('promoted', companyA);
    expect((await inbox(operator)).data.map((n) => n.title)).toEqual(['Başlık promoted']);
    await pool.query('DELETE FROM user_roles WHERE tenant_id = $1 AND user_id = $2', [tenantA, operatorId]);
    await pool.end();
    expect(await inbox(operator)).toMatchObject({ data: [], meta: { unreadCount: 0 } });
  });

  it('announces a sync job that fails for good', async () => {
    const kind = `dsh3-${run}`;
    sync.registerKind(
      kind,
      async () => {
        throw new UnrecoverableError('boom');
      },
      { attempts: 1, backoffMs: 20, parse: (raw) => raw, usesLiveApi: false },
    );
    await asA(() =>
      sync.startForAccount({
        companyId: companyA,
        channelAccountId: accountA,
        kind,
        payload: {},
        idempotencyKey: 'x',
      }),
    );
    await waitFor(async () => (await inbox(owner)).data.some((n) => n.title.startsWith('Senkron başarısız')));
  });
});
