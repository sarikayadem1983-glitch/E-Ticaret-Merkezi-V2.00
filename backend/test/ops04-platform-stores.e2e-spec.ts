import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  currentTotpStep,
  generateTotpCode,
} from './../src/auth/totp.engine.js';
import { PlatformAdminService } from './../src/platform/platform-admin.service.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9-Platform';

describe('OPS-04 platform store list and switches (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ops04s-a-${run}`, `ops04s-b-${run}`];
  const email = `stores-${run}@platform.test`;
  const saved = process.env.PLATFORM_JWT_SECRET;
  let secret: string;
  let platform: string;
  const store: { id: string; token: string }[] = [];
  let step = 0;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, body: object, token = platform) =>
    http().post(`/api/v1/platform/${path}`).set(bearer(token)).send(body);
  const list = async (search = run) =>
    (
      await http()
        .get(`/api/v1/platform/stores?search=${search}`)
        .set(bearer(platform))
        .expect(200)
    ).body.data as {
      id: string;
      isActive: boolean;
      owners: string[];
      portals: string[];
      users: number;
    }[];
  /** Each confirmation needs a code of a later time step than the one before. */
  const code = async () => {
    for (;;) {
      const next = currentTotpStep() + 1n;
      if (Number(next) > step) {
        step = Number(next);
        return generateTotpCode(secret, next);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const me = (token: string) =>
    http().get('/api/v1/auth/me').set(bearer(token));
  const rows = async (sql: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      return (await pool.query(sql, params)).rows as Record<string, unknown>[];
    } finally {
      await pool.end();
    }
  };

  beforeAll(async () => {
    process.env.PLATFORM_JWT_SECRET = randomBytes(32).toString('base64');
    app = await createTestApp();
    const admins = app.get(PlatformAdminService);
    ({ secret } = await admins.create(email, PASSWORD));
    step = Number(currentTotpStep() - 1n);
    platform = (
      await http()
        .post('/api/v1/platform/auth/login')
        .send({
          email,
          password: PASSWORD,
          code: generateTotpCode(secret, BigInt(step)),
        })
        .expect(200)
    ).body.data.accessToken as string;
    for (const slug of slugs) {
      const res = await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      });
      const token = res.body.data.accessToken as string;
      store.push({
        token,
        id: (await me(token).expect(200)).body.data.tenantId as string,
      });
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    const pool = ownerPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL app.allow_audit_purge = 'on'");
      await client.query(
        'DELETE FROM platform_audit_logs WHERE admin_id IN (SELECT id FROM platform_admins WHERE email = $1)',
        [email],
      );
      await client.query('DELETE FROM platform_admins WHERE email = $1', [
        email,
      ]);
      await client.query('COMMIT');
    } finally {
      client.release();
      await pool.end();
    }
    if (saved === undefined) delete process.env.PLATFORM_JWT_SECRET;
    else process.env.PLATFORM_JWT_SECRET = saved;
  });

  it('refuses store sessions and anonymous calls on every route', async () => {
    const id = store[1].id;
    for (const token of [store[0].token, 'x']) {
      await http()
        .get('/api/v1/platform/stores')
        .set(bearer(token))
        .expect(401);
      await post(
        `stores/${id}/suspend`,
        { reason: 'x', code: '000000' },
        token,
      ).expect(401);
      await post(
        `stores/${id}/resume`,
        { reason: 'x', code: '000000' },
        token,
      ).expect(401);
      await post(
        'stores/portals',
        {
          tenantIds: [id],
          modules: ['trendyol'],
          status: 'disabled',
          reason: 'x',
        },
        token,
      ).expect(401);
    }
    await me(store[1].token).expect(200);
  });

  it('lists each store with its own owner, counts and portals', async () => {
    const found = await list();
    expect(found).toHaveLength(2);
    const a = found.find((s) => s.id === store[0].id)!;
    expect(a).toMatchObject({
      isActive: true,
      users: 1,
      owners: [`${slugs[0]}@test.local`],
    });
    expect(a.portals).toEqual(expect.arrayContaining(['panel', 'trendyol']));
  });

  it('suspends with a fresh code only, cuts the open session, and resumes', async () => {
    const id = store[0].id;
    await post(`stores/${id}/suspend`, {
      reason: 'deneme',
      code: '000000',
    }).expect(403);
    await me(store[0].token).expect(200);

    const used = await code();
    await post(`stores/${id}/suspend`, {
      reason: 'deneme',
      code: used,
    }).expect(200);
    expect((await me(store[0].token)).status).toBeGreaterThanOrEqual(401);
    await me(store[1].token).expect(200);
    // The same code cannot be replayed.
    await post(`stores/${id}/resume`, { reason: 'x', code: used }).expect(403);

    await post(`stores/${id}/resume`, {
      reason: 'çözüldü',
      code: await code(),
    }).expect(200);
    expect((await list(slugs[0]))[0].isActive).toBe(true);
    const audit = await rows(
      "SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND module = 'platform'",
      [id],
    );
    expect(audit).toHaveLength(2);
    // The store never sees the operator's address or browser.
    const origins = await rows(
      "SELECT ip_address, user_agent FROM audit_logs WHERE tenant_id = $1 AND module = 'platform'",
      [id],
    );
    for (const o of origins) {
      expect(o).toEqual({ ip_address: null, user_agent: null });
    }
    const logged = await rows(
      "SELECT action FROM platform_audit_logs WHERE detail->>'tenantId' = $1",
      [id],
    );
    expect(logged.map((r) => r.action).sort()).toEqual([
      'store_resumed',
      'store_suspended',
    ]);
    await post(`stores/${id}/suspend`, {
      reason: '   ',
      code: '123456',
    }).expect(422);
  }, 120_000);

  it('switches portals of several stores, each audited, all or nothing per store', async () => {
    const tenantIds = store.map((s) => s.id);
    const res = await post('stores/portals', {
      tenantIds: [...tenantIds, randomUUID()],
      modules: ['trendyol', 'hepsiburada'],
      status: 'disabled',
      reason: 'ödeme yok',
    }).expect(200);
    expect(res.body.data.changed).toBe(2);
    expect(res.body.data.failed).toHaveLength(1);
    for (const s of await list()) expect(s.portals).not.toContain('trendyol');

    // Closing everything is refused and changes nothing.
    const none = await post('stores/portals', {
      tenantIds: [tenantIds[0]],
      modules: ['panel', 'efatura'],
      status: 'disabled',
      reason: 'hepsi',
    }).expect(200);
    expect(none.body.data).toMatchObject({ changed: 0 });
    expect((await list(slugs[0]))[0].portals).toContain('panel');

    await post('stores/portals', {
      tenantIds,
      modules: ['bogus'],
      status: 'disabled',
      reason: 'x',
    }).expect(422);
  });
});
