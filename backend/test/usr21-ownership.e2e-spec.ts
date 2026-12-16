import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { currentTotpStep, generateTotpCode } from '../src/auth/totp.engine.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

interface Session {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

describe('USR-21 ownership transfer (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs: string[] = [];
  const saved: Record<string, string | undefined> = {};
  let n = 0;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  const session = async (
    token: string,
    refreshToken: string,
  ): Promise<Session> => {
    const me = await http()
      .get('/api/v1/auth/me')
      .set(bearer(token))
      .expect(200);
    return {
      userId: me.body.data.id ?? me.body.data.userId,
      accessToken: token,
      refreshToken,
    };
  };
  const login = async (email: string) => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return session(res.body.data.accessToken, res.body.data.refreshToken);
  };
  /** A fresh store with its owner and two admins. */
  const store = async () => {
    const slug = `usr21-${n++}-${run}`;
    slugs.push(slug);
    const res = await registerOwner(app, {
      tenantName: slug,
      tenantSlug: slug,
      name: 'Sahip',
      email: `${slug}@test.local`,
      password: PASSWORD,
    });
    const owner = await session(
      res.body.data.accessToken,
      res.body.data.refreshToken,
    );
    const pool = ownerPool();
    const tenantId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM tenants WHERE slug = $1',
        [slug],
      )
    ).rows[0].id;
    await pool.end();
    const admin = async (name: string) => {
      const email = `${name}-${slug}@test.local`;
      await seedMember({
        email,
        name,
        passwordHash: await hash(PASSWORD),
        lastTenantId: tenantId,
        memberships: [
          { tenantId, roleId: await systemRoleId(tenantId, 'admin') },
        ],
      });
      return login(email);
    };
    return { tenantId, owner, a: await admin('a'), b: await admin('b') };
  };
  const transfer = (
    from: Session,
    to: string,
    body: object = { password: PASSWORD },
  ) =>
    http()
      .post(`/api/v1/users/${to}/transfer-ownership`)
      .set(bearer(from.accessToken))
      .send(body);
  const roles = async (tenantId: string) => {
    const pool = ownerPool();
    const { rows } = await pool.query<{ user_id: string; key: string }>(
      'SELECT ur.user_id, r.key FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.tenant_id = $1',
      [tenantId],
    );
    await pool.end();
    return Object.fromEntries(rows.map((r) => [r.user_id, r.key]));
  };

  beforeAll(async () => {
    saved.TOTP_ENCRYPTION_KEY = process.env.TOTP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
    app = await createTestApp();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    if (saved.TOTP_ENCRYPTION_KEY === undefined)
      delete process.env.TOTP_ENCRYPTION_KEY;
    await purgeTenants(slugs);
  });

  it('moves ownership, makes the old owner an admin and ends both sessions', async () => {
    const s = await store();
    await transfer(s.owner, s.a.userId).expect(200);
    const after = await roles(s.tenantId);
    expect([after[s.a.userId], after[s.owner.userId]]).toEqual([
      'owner',
      'admin',
    ]);
    for (const old of [s.owner, s.a]) {
      await http()
        .get('/api/v1/users')
        .set(bearer(old.accessToken))
        .expect(401);
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: old.refreshToken })
        .expect(401);
    }
    const pool = ownerPool();
    const audit = await pool.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'ROLE_CHANGED'",
      [s.tenantId],
    );
    await pool.end();
    expect(audit.rows[0].n).toBe(2);
  });

  it('needs the owner, the right password and another active member', async () => {
    const s = await store();
    await transfer(s.a, s.b.userId).expect(403);
    const wrong = await transfer(s.owner, s.a.userId, {
      password: 'Wrong-Password-1',
    }).expect(403);
    expect(wrong.body.error.code).toBe('REAUTH_FAILED');
    await transfer(s.owner, s.owner.userId).expect(403);
    await transfer(s.owner, randomUUID()).expect(404);
    await http()
      .post(`/api/v1/users/${s.a.userId}/deactivate`)
      .set(bearer(s.owner.accessToken))
      .expect(200);
    const inactive = await transfer(s.owner, s.a.userId).expect(409);
    expect(inactive.body.error.code).toBe('TARGET_NOT_ACTIVE');
    expect((await roles(s.tenantId))[s.owner.userId]).toBe('owner');
  });

  it('asks for the second factor when the owner uses 2FA', async () => {
    const s = await store();
    const setup = await http()
      .post('/api/v1/auth/2fa/setup')
      .send({ password: PASSWORD })
      .set(bearer(s.owner.accessToken))
      .expect(200);
    const secret = setup.body.data.secret as string;
    const confirm = await http()
      .post('/api/v1/auth/2fa/confirm')
      .set(bearer(s.owner.accessToken))
      .send({ code: generateTotpCode(secret, currentTotpStep()) })
      .expect(200);
    const missing = await transfer(s.owner, s.a.userId).expect(403);
    expect(missing.body.error.code).toBe('TWO_FACTOR_CODE_REQUIRED');
    await transfer(s.owner, s.a.userId, {
      password: PASSWORD,
      code: '000000',
    }).expect(403);
    await transfer(s.owner, s.a.userId, {
      password: PASSWORD,
      code: (confirm.body.data.recoveryCodes as string[])[0],
    }).expect(200);
  });

  it('lets only one of two concurrent transfers through', async () => {
    const s = await store();
    const results = await Promise.all([
      transfer(s.owner, s.a.userId),
      transfer(s.owner, s.b.userId),
    ]);
    expect(results.map((r) => r.status).filter((x) => x === 200)).toHaveLength(
      1,
    );
    const owners = Object.values(await roles(s.tenantId)).filter(
      (k) => k === 'owner',
    );
    expect(owners).toHaveLength(1);
  });
});
