import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { vi } from 'vitest';
import type { App } from 'supertest/types.js';
import { currentTotpStep, generateTotpCode } from '../src/auth/totp.engine.js';
import { MailService } from '../src/mail/mail.service.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
} from './helpers.js';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));
const PASSWORD = 'Correct-Horse-9';

/** OPS-07 audit findings: 2FA policy enforcement, 2FA setup, report schedules. */
describe('OPS-07 audit fixes (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs: string[] = [];
  const saved = process.env.TOTP_ENCRYPTION_KEY;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  const store = async (name: string) => {
    const slug = `ops07-${name}-${run}`;
    slugs.push(slug);
    const res = await registerOwner(app, {
      tenantName: slug,
      tenantSlug: slug,
      name: 'Sahip',
      email: `${slug}@test.local`,
      password: PASSWORD,
    });
    const pool = ownerPool();
    const tenantId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM tenants WHERE slug = $1',
        [slug],
      )
    ).rows[0].id;
    await pool.end();
    return { slug, tenantId, owner: res.body.data.accessToken as string };
  };

  /** `admin` is a store-wide role; `viewer` is granted per company. */
  const member = async (
    s: { slug: string; tenantId: string; owner: string },
    role: 'admin' | 'viewer',
  ) => {
    const email = `${role}-${s.slug}@test.local`;
    const userId = await seedMember({
      email,
      name: role,
      passwordHash: await hash(PASSWORD),
      lastTenantId: s.tenantId,
      memberships: [
        {
          tenantId: s.tenantId,
          roleId:
            role === 'admin' ? await systemRoleId(s.tenantId, role) : undefined,
        },
      ],
    });
    if (role === 'viewer') {
      const company = await http()
        .post('/api/v1/companies')
        .set(bearer(s.owner))
        .send({
          legalName: `Firma ${s.slug}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201);
      const pool = ownerPool();
      await pool.query(
        `INSERT INTO user_company_roles (tenant_id, user_id, company_id, role_id)
         VALUES ($1, $2, $3, $4)`,
        [
          s.tenantId,
          userId,
          company.body.data.id,
          await systemRoleId(s.tenantId, role),
        ],
      );
      await pool.end();
    }
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return res.body.data.accessToken as string;
  };

  // The API only lets an owner who already uses 2FA turn this on.
  const requireTwoFactor = async (tenantId: string) => {
    const pool = ownerPool();
    await pool.query(
      'UPDATE tenants SET require_2fa_for_admins = true WHERE id = $1',
      [tenantId],
    );
    await pool.end();
  };

  beforeAll(async () => {
    process.env.TOTP_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
    app = await createTestApp();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    if (saved === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    await purgeTenants(slugs);
  });

  it('blocks an admin without 2FA once the store requires it', async () => {
    const s = await store('policy');
    const admin = await member(s, 'admin');
    await http().get('/api/v1/users').set(bearer(admin)).expect(200);
    await requireTwoFactor(s.tenantId);

    const blocked = await http()
      .get('/api/v1/users')
      .set(bearer(admin))
      .expect(403);
    expect(blocked.body.error.code).toBe('TWO_FACTOR_ENROLMENT_REQUIRED');

    // What is needed to enrol (or leave) stays open.
    await http().get('/api/v1/auth/me').set(bearer(admin)).expect(200);
    await http().get('/api/v1/auth/2fa/status').set(bearer(admin)).expect(200);
    await http()
      .post('/api/v1/auth/2fa/setup')
      .set(bearer(admin))
      .send({ password: 'Wrong-Horse-9' })
      .expect(401);
    await http()
      .post('/api/v1/auth/2fa/setup')
      .set(bearer(admin))
      .send({ password: PASSWORD })
      .expect(200);
  });

  it('does not require 2FA from a viewer', async () => {
    const s = await store('viewer');
    const viewer = await member(s, 'viewer');
    await requireTwoFactor(s.tenantId);
    await http().get('/api/v1/companies').set(bearer(viewer)).expect(200);
  });

  it("does not let a viewer stop or send someone else's schedule", async () => {
    const s = await store('reports');
    const viewer = await member(s, 'viewer');
    const me = await http()
      .get('/api/v1/auth/me')
      .set(bearer(s.owner))
      .expect(200);
    const created = await http()
      .post('/api/v1/reports/schedules')
      .set(bearer(s.owner))
      .send({
        reportType: 'sales',
        format: 'xlsx',
        cadence: 'weekly',
        recipientUserId: me.body.data.id ?? me.body.data.userId,
      })
      .expect(201);
    const id = created.body.data.id as string;
    // Company-scoped readers cannot schedule a tenant-wide report.
    await http()
      .post('/api/v1/reports/schedules')
      .set(bearer(viewer))
      .send({
        reportType: 'sales',
        format: 'xlsx',
        cadence: 'weekly',
        recipientUserId: me.body.data.id ?? me.body.data.userId,
      })
      .expect(403);
    for (const action of ['deactivate', 'send-now']) {
      await http()
        .post(`/api/v1/reports/schedules/${id}/${action}`)
        .set(bearer(viewer))
        .expect(403);
    }
    await http()
      .post(`/api/v1/reports/schedules/${id}/send-now`)
      .set(bearer(s.owner))
      .expect(200);
    await http()
      .post(`/api/v1/reports/schedules/${id}/send-now`)
      .set(bearer(s.owner))
      .expect(429);
  });

  it('mails the account when 2FA is switched on, and survives a mail failure', async () => {
    const s = await store('notice');
    const send = vi
      .spyOn(app.get(MailService), 'send')
      .mockRejectedValue(new Error('smtp down'));
    try {
      const setup = await http()
        .post('/api/v1/auth/2fa/setup')
        .set(bearer(s.owner))
        .send({ password: PASSWORD })
        .expect(200);
      const code = generateTotpCode(
        setup.body.data.secret as string,
        currentTotpStep(),
      );
      await http()
        .post('/api/v1/auth/2fa/confirm')
        .set(bearer(s.owner))
        .send({ code })
        .expect(200);
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: `${s.slug}@test.local`,
          subject: 'İki adımlı doğrulama açıldı',
        }),
      );
    } finally {
      send.mockRestore();
    }
  });
});
