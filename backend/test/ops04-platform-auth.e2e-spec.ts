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
  appPool,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9-Platform';
const WRONG = 'Wrong-Horse-9-Platform';

describe('OPS-04 platform admin sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let admins: PlatformAdminService;
  const run = randomUUID().slice(0, 8);
  const slug = `ops04-${run}`;
  const emails: string[] = [];
  const saved = process.env.PLATFORM_JWT_SECRET;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = (email: string, password: string, code: string) =>
    http().post('/api/v1/platform/auth/login').send({ email, password, code });
  const me = (token: string) =>
    http().get('/api/v1/platform/auth/me').set(bearer(token));

  /** A code of the current step, or of `offset` steps around it. */
  const code = (secret: string, offset = 0) =>
    generateTotpCode(secret, currentTotpStep() + BigInt(offset));

  async function newAdmin(name: string) {
    const email = `${name}-${run}@platform.test`;
    emails.push(email);
    const { secret } = await admins.create(email, PASSWORD);
    return { email, secret };
  }

  beforeAll(async () => {
    process.env.PLATFORM_JWT_SECRET = randomBytes(32).toString('base64');
    app = await createTestApp();
    admins = app.get(PlatformAdminService);
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants([slug]);
    const pool = ownerPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL app.allow_audit_purge = 'on'");
      await client.query(
        'DELETE FROM platform_audit_logs WHERE admin_id IN (SELECT id FROM platform_admins WHERE email = ANY($1))',
        [emails],
      );
      await client.query('DELETE FROM platform_admins WHERE email = ANY($1)', [
        emails,
      ]);
      await client.query('COMMIT');
    } finally {
      client.release();
      await pool.end();
    }
    if (saved === undefined) delete process.env.PLATFORM_JWT_SECRET;
    else process.env.PLATFORM_JWT_SECRET = saved;
  });

  it('signs in with password and TOTP, and reads its own identity', async () => {
    const a = await newAdmin('ok');
    const res = await login(a.email, PASSWORD, code(a.secret)).expect(200);
    expect(res.body.data.expiresIn).toBe(900);
    const own = await me(res.body.data.accessToken).expect(200);
    expect(own.body.data).toEqual({ id: expect.any(String), email: a.email });
  });

  it('answers every failure the same way', async () => {
    const a = await newAdmin('generic');
    const answers = [
      await login(a.email, WRONG, code(a.secret)),
      await login(a.email, PASSWORD, '000000'),
      await login(`nobody-${run}@platform.test`, PASSWORD, code(a.secret)),
    ];
    for (const r of answers) {
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('PLATFORM_LOGIN_FAILED');
      expect(r.body.error.message).toBe(answers[0].body.error.message);
    }
  });

  it('accepts a TOTP code only once', async () => {
    const a = await newAdmin('replay');
    const once = code(a.secret);
    await login(a.email, PASSWORD, once).expect(200);
    await login(a.email, PASSWORD, once).expect(401);
  });

  it('locks the account after five failures', async () => {
    const a = await newAdmin('lock');
    for (let i = 0; i < 5; i++) {
      await login(a.email, WRONG, '000000').expect(401);
    }
    await login(a.email, PASSWORD, code(a.secret)).expect(401);
  }, 30_000);

  // A crash between counting the fifth failure and locking must not lock for good.
  it('turns a count without a lock into a lock that expires', async () => {
    const a = await newAdmin('stuck');
    const pool = ownerPool();
    try {
      await pool.query(
        'UPDATE platform_admins SET failed_login_count = 6, locked_until = NULL WHERE email = $1',
        [a.email],
      );
      await login(a.email, PASSWORD, code(a.secret)).expect(401);
      const { rows } = await pool.query<{ locked_until: Date | null }>(
        'SELECT locked_until FROM platform_admins WHERE email = $1',
        [a.email],
      );
      expect(rows[0].locked_until).not.toBeNull();
      await pool.query(
        `UPDATE platform_admins SET locked_until = now() - interval '1 minute' WHERE email = $1`,
        [a.email],
      );
      await login(a.email, PASSWORD, code(a.secret)).expect(200);
    } finally {
      await pool.end();
    }
  });

  it('a disabled or signed-out admin loses the session at once', async () => {
    const a = await newAdmin('off');
    const first = (
      await login(a.email, PASSWORD, code(a.secret, -1)).expect(200)
    ).body.data.accessToken as string;
    await http()
      .post('/api/v1/platform/auth/logout')
      .set(bearer(first))
      .expect(200);
    await me(first).expect(401);

    const second = (await login(a.email, PASSWORD, code(a.secret)).expect(200))
      .body.data.accessToken as string;
    await admins.disable(a.email);
    await me(second).expect(401);
    await login(a.email, PASSWORD, code(a.secret, 1)).expect(401);
  });

  it('keeps store sessions and platform sessions apart', async () => {
    const owner = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
    await me(owner).expect(401);
    await http().get('/api/v1/platform/auth/me').expect(401);

    const a = await newAdmin('apart');
    const admin = (await login(a.email, PASSWORD, code(a.secret)).expect(200))
      .body.data.accessToken as string;
    await http().get('/api/v1/users').set(bearer(admin)).expect(401);
  });

  it('records sign-ins in a log the application cannot rewrite', async () => {
    const a = await newAdmin('audit');
    await login(a.email, WRONG, '000000').expect(401);
    await login(a.email, PASSWORD, code(a.secret)).expect(200);
    const owner = ownerPool();
    const asApp = appPool();
    try {
      const { rows } = await owner.query<{ action: string }>(
        `SELECT l.action FROM platform_audit_logs l
         JOIN platform_admins p ON p.id = l.admin_id
         WHERE p.email = $1 ORDER BY l.created_at`,
        [a.email],
      );
      expect(rows.map((r) => r.action)).toEqual([
        'admin_created',
        'login_failed',
        'login',
      ]);
      await expect(
        asApp.query('UPDATE platform_audit_logs SET action = $1', ['x']),
      ).rejects.toThrow();
      await expect(
        asApp.query('DELETE FROM platform_audit_logs'),
      ).rejects.toThrow();
    } finally {
      await owner.end();
      await asApp.end();
    }
  });

  it('does not exist when no platform secret is configured', async () => {
    const secret = process.env.PLATFORM_JWT_SECRET;
    delete process.env.PLATFORM_JWT_SECRET;
    try {
      await login('x@platform.test', PASSWORD, '000000').expect(404);
      await http().get('/api/v1/platform/auth/me').expect(404);
    } finally {
      process.env.PLATFORM_JWT_SECRET = secret;
    }
  });
});
