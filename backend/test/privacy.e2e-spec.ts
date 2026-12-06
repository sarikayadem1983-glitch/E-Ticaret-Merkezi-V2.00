import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { App } from 'supertest/types.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
} from './helpers.js';

const PASSWORD = 'Sifre-12345';

/** OPS-05: own personal data export and own account erasure (KVKK m.11). */
describe('privacy: export and erasure (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `kvkk-${run}`;
  const slug2 = `kvkk2-${run}`;
  const ownerEmail = `kvkk-owner-${run}@test.local`;
  let ownerToken = '';
  let tenantId = '';
  let adminRole = '';

  const http = () => request(app.getHttpServer());
  const login = (email: string, password = PASSWORD) =>
    http().post('/api/v1/auth/login').send({ email, password });

  const sql = async <T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<T[]> => {
    const pool = ownerPool();
    try {
      return (await pool.query(text, params)).rows as T[];
    } finally {
      await pool.end();
    }
  };

  const member = async (label: string) => {
    const email = `${label}-${run}@test.local`;
    const userId = await seedMember({
      email,
      name: `Üye ${label}`,
      passwordHash: await hash(PASSWORD),
      memberships: [{ tenantId, roleId: adminRole }],
      lastTenantId: tenantId,
    });
    const session = (await login(email).expect(200)).body.data as {
      accessToken: string;
      refreshToken: string;
    };
    return { email, userId, session };
  };

  beforeAll(async () => {
    app = await createTestApp();
    const res = await registerOwner(app, {
      tenantName: `KVKK ${run}`,
      tenantSlug: slug,
      name: 'Sahip',
      email: ownerEmail,
      password: PASSWORD,
    });
    ownerToken = res.body.data.accessToken;
    tenantId = claims(ownerToken).tid;
    adminRole = await systemRoleId(tenantId, 'admin');
  });

  afterAll(async () => {
    await purgeTenants([slug, slug2]);
    await app.close();
  }, 60_000);

  it('exports only the caller own data and audits PII_READ', async () => {
    const res = await http()
      .get('/api/v1/auth/me/export')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const data = res.body.data;
    expect(data.profile.email).toBe(ownerEmail);
    expect(data.profile).not.toHaveProperty('passwordHash');
    expect(data.memberships).toEqual([
      expect.objectContaining({ tenantSlug: slug, status: 'active' }),
    ]);
    expect(data.retentionPeriods.length).toBeGreaterThan(0);

    const rows = await sql(
      `SELECT after FROM audit_logs WHERE tenant_id = $1
       AND action = 'PII_READ' AND entity_type = 'PersonalDataExport'`,
      [tenantId],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(ownerEmail);
  });

  it('requires authentication', async () => {
    await http().get('/api/v1/auth/me/export').expect(401);
    await http()
      .post('/api/v1/auth/me/erase')
      .send({ password: PASSWORD })
      .expect(401);
  });

  it('refuses a wrong password and keeps the account', async () => {
    const m = await member('wrong');
    const res = await http()
      .post('/api/v1/auth/me/erase')
      .set('Authorization', `Bearer ${m.session.accessToken}`)
      .send({ password: 'Yanlis-12345' })
      .expect(403);
    expect(res.body.error.code).toBe('INVALID_PASSWORD');
    await login(m.email).expect(200);
  });

  it('refuses the store owner', async () => {
    const res = await http()
      .post('/api/v1/auth/me/erase')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ password: PASSWORD })
      .expect(409);
    expect(res.body.error.code).toBe('OWNER_CANNOT_ERASE');
    await login(ownerEmail).expect(200);
  });

  it('refuses the owner of a suspended store, erasing via another store', async () => {
    const res2 = await registerOwner(app, {
      tenantName: `KVKK askı ${run}`,
      tenantSlug: slug2,
      name: 'Askı Sahip',
      email: `kvkk-owner2-${run}@test.local`,
      password: PASSWORD,
    });
    const suspended = claims(res2.body.data.accessToken).tid;
    const ownerRole = await systemRoleId(suspended, 'owner');
    const email = `dual-${run}@test.local`;
    const userId = await seedMember({
      email,
      name: 'Çift Üye',
      passwordHash: await hash(PASSWORD),
      memberships: [
        { tenantId: suspended, roleId: ownerRole },
        { tenantId, roleId: adminRole },
      ],
      lastTenantId: tenantId,
    });
    await sql('UPDATE tenants SET is_active = false WHERE id = $1', [
      suspended,
    ]);
    const session = (await login(email).expect(200)).body.data;
    expect(claims(session.accessToken).tid).toBe(tenantId);

    const res = await http()
      .post('/api/v1/auth/me/erase')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ password: PASSWORD })
      .expect(409);
    expect(res.body.error.code).toBe('OWNER_CANNOT_ERASE');
    const [user] = await sql<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM users WHERE id = $1',
      [userId],
    );
    expect(user.deleted_at).toBeNull();
  });

  it('erases a member: personal data gone, sessions ended, audit kept', async () => {
    const m = await member('erase');
    await http()
      .post('/api/v1/auth/me/erase')
      .set('Authorization', `Bearer ${m.session.accessToken}`)
      .send({ password: PASSWORD })
      .expect(204);

    const [user] = await sql<{
      name: string;
      email: string;
      is_active: boolean;
      deleted_at: Date | null;
    }>('SELECT name, email, is_active, deleted_at FROM users WHERE id = $1', [
      m.userId,
    ]);
    expect(user.name).toBe('Silinmiş kullanıcı');
    expect(user.email).toBe(`silinmis-${m.userId}@erased.invalid`);
    expect(user.is_active).toBe(false);
    expect(user.deleted_at).not.toBeNull();

    const [membership] = await sql<{ status: string }>(
      'SELECT status FROM tenant_memberships WHERE user_id = $1',
      [m.userId],
    );
    expect(membership.status).toBe('inactive');
    const live = await sql(
      'SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [m.userId],
    );
    expect(live).toHaveLength(0);

    // No invitation keeps the old address (accepted or pending).
    const invites = await sql('SELECT 1 FROM invitations WHERE email = $1', [
      m.email,
    ]);
    expect(invites).toHaveLength(0);

    // Old access token, old refresh token and the old password all stop working.
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${m.session.accessToken}`)
      .expect(401);
    await http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: m.session.refreshToken })
      .expect(401);
    await login(m.email).expect(401);

    const audit = await sql<{ actor_user_id: string; after: unknown }>(
      `SELECT actor_user_id, after FROM audit_logs
       WHERE entity_id = $1 AND action = 'PII_ERASED'`,
      [m.userId],
    );
    expect(audit).toEqual([
      { actor_user_id: m.userId, after: { erased: true } },
    ]);
    // Earlier audit rows of the user are not touched (immutable).
    const earlier = await sql(
      `SELECT 1 FROM audit_logs WHERE actor_user_id = $1 AND action = 'LOGIN'`,
      [m.userId],
    );
    expect(earlier.length).toBeGreaterThan(0);
  });
});
