import { PRIVACY_NOTICE_VERSION } from '../src/legal/privacy-notice.js';
import type { INestApplication, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { config } from 'dotenv';
import pg from 'pg';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { AuthService } from './../src/auth/auth.service.js';
import {
  AUTH_RATE_LIMITS,
  type AuthRateLimits,
  DEFAULT_AUTH_RATE_LIMITS,
} from './../src/rate-limit/rate-limit.config.js';
import { loadSecurityConfig } from './../src/config/security.config.js';
import { setupApp } from './../src/setup-app.js';

config({ path: '../.env', quiet: true });

/** Connection as the least-privileged application role, exactly like the running app. */
export function appPool(): pg.Pool {
  return new pg.Pool({ connectionString: required('DATABASE_URL'), max: 2 });
}

/** Connection as the schema owner. Test cleanup only: the app role cannot purge audit logs. */
export function ownerPool(): pg.Pool {
  return new pg.Pool({
    connectionString: required('MIGRATION_DATABASE_URL'),
    max: 2,
  });
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Removes test tenants and everything they own, plus users left without any
 * membership. audit_logs is append-only, so its rows are removed by the table
 * owner under the purge flag the trigger allows.
 */
export async function purgeTenants(slugs: string[]): Promise<void> {
  const pool = ownerPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM tenants WHERE slug = ANY($1)',
      [slugs],
    );
    const ids = rows.map((r) => r.id);
    if (ids.length > 0) {
      const users = await client.query<{ id: string }>(
        'SELECT user_id AS id FROM tenant_memberships WHERE tenant_id = ANY($1)',
        [ids],
      );
      await client.query("SET LOCAL app.allow_audit_purge = 'on'");
      await client.query("SET LOCAL app.allow_stock_purge = 'on'");
      for (const table of [
        'audit_logs',
        'invitations',
        'user_company_roles',
        'user_roles',
        'refresh_tokens',
        'report_schedules',
        'notification_preferences',
        'notifications',
        'tenant_memberships',
        'product_images',
        'automation_suggestions',
        'automation_rules',
        'purchase_receipts',
        'purchase_order_lines',
        'purchase_orders',
        'suppliers',
        'stock_thresholds',
        'stock_reservations',
        'stock_movements',
        'stock_levels',
        'warehouses',
        'e_invoice_usage',
        'e_invoices',
        'e_invoice_accounts',
        'listing_cost_overrides',
        'category_commissions',
        'shipping_brackets',
        'cost_profiles',
        'order_return_items',
        'order_returns',
        'order_status_history',
        'settlement_items',
        'order_items',
        'pack_session_items',
        'pack_sessions',
        'orders',
        'customers',
        'channel_external_refs',
        'sync_jobs',
        'import_jobs',
        'channel_questions',
        'channel_buybox',
        'channel_accounts',
        'product_channel_attribute_values',
        'attribute_channel_mappings',
        'category_channel_mappings',
        'channel_category_attributes',
        'channel_categories',
        'variant_attribute_values',
        'ad_spends',
        'campaign_items',
        'campaigns',
        'ai_product_suggestions',
        'ai_usage_ledger',
        'variant_prices',
        'product_variants',
        'products',
        'rule_engine_logs',
        'rule_engine_rules',
        'attribute_values',
        'attributes',
        'categories',
        'brands',
        'companies',
        'roles',
      ]) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [
          ids,
        ]);
      }
      // INF-20: registration issues an e-mail verification token.
      await client.query(
        `DELETE FROM user_tokens t WHERE t.user_id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.user_id = t.user_id)`,
        [users.rows.map((r) => r.id)],
      );
      await client.query(
        `DELETE FROM users u WHERE u.id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.user_id = u.id)`,
        [users.rows.map((r) => r.id)],
      );
      await client.query(
        'DELETE FROM support_access_grants WHERE tenant_id = ANY($1)',
        [ids],
      );
      await client.query('DELETE FROM tenant_modules WHERE tenant_id = ANY($1)', [
        ids,
      ]);
      await client.query('DELETE FROM tenants WHERE id = ANY($1)', [ids]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/** Decodes (without verifying) the access token's claims. */
export function claims(accessToken: string): {
  sub: string;
  tid: string;
  perms: string[];
  ver?: number;
} {
  return JSON.parse(
    Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'),
  );
}

/**
 * Test fixture: a global user plus an active (or inactive) membership in each
 * tenant, with the given role id per tenant. Runs as the schema owner.
 */
export async function seedMember(input: {
  email: string;
  name: string;
  passwordHash: string;
  memberships: {
    tenantId: string;
    roleId?: string;
    status?: 'active' | 'inactive';
  }[];
  lastTenantId?: string;
}): Promise<string> {
  const pool = ownerPool();
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (id, name, email, password_hash, last_tenant_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) RETURNING id`,
      [input.name, input.email, input.passwordHash, input.lastTenantId ?? null],
    );
    const userId = rows[0].id;
    for (const m of input.memberships) {
      await pool.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, status, deactivated_at, updated_at)
         VALUES ($1, $2, $3::membership_status, CASE WHEN $3 = 'inactive' THEN now() END, now())`,
        [m.tenantId, userId, m.status ?? 'active'],
      );
      if (m.roleId) {
        await pool.query(
          `INSERT INTO user_roles (tenant_id, user_id, role_id, updated_at) VALUES ($1, $2, $3, now())`,
          [m.tenantId, userId, m.roleId],
        );
      }
    }
    return userId;
  } finally {
    await pool.end();
  }
}

/** Id of a tenant's system role, e.g. 'admin'. */
export async function systemRoleId(
  tenantId: string,
  key: string,
): Promise<string> {
  const pool = ownerPool();
  try {
    const { rows } = await pool.query<{ id: string }>(
      'SELECT id FROM roles WHERE tenant_id = $1 AND key = $2',
      [tenantId, key],
    );
    if (!rows[0]) throw new Error(`no ${key} role`);
    return rows[0].id;
  } finally {
    await pool.end();
  }
}

/** Effectively unlimited, so suites that log in many times are not throttled. */
export const RELAXED_RATE_LIMITS: AuthRateLimits = {
  ...DEFAULT_AUTH_RATE_LIMITS,
  loginPerIp: { limit: 1_000_000, windowMs: 60_000 },
  loginPerAccountIp: { free: 1_000_000, baseMs: 1, maxMs: 1, windowMs: 60_000 },
  loginPerAccount: { free: 1_000_000, baseMs: 1, maxMs: 1, windowMs: 60_000 },
  registerPerIp: { limit: 1_000_000, windowMs: 60_000 },
  registerPerAccount: { limit: 1_000_000, windowMs: 60_000 },
  erasePerUser: { limit: 1_000_000, windowMs: 60_000 },
  refreshPerIp: { limit: 1_000_000, windowMs: 60_000 },
  invitationLookupPerIp: { limit: 1_000_000, windowMs: 60_000 },
  invitationAcceptPerIp: { limit: 1_000_000, windowMs: 60_000 },
  invitationResendPerInvitation: { limit: 1_000_000, windowMs: 60_000 },
  invitationSendPerTenant: { limit: 1_000_000, windowMs: 60_000 },
  passwordForgotPerIp: { limit: 1_000_000, windowMs: 60_000 },
  tokenUsePerIp: { limit: 1_000_000, windowMs: 60_000 },
};

/**
 * Boots the real app with the production pipeline (setupApp). Security settings
 * come from `env` merged over a safe local baseline, so tests are deterministic.
 */
export async function createTestApp(
  env: Record<string, string | undefined> = {},
  extra: {
    controllers?: Type[];
    rateLimits?: AuthRateLimits;
    providers?: { provide: unknown; useValue: unknown }[];
  } = {},
): Promise<NestExpressApplication> {
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: extra.controllers ?? [],
  })
    .overrideProvider(AUTH_RATE_LIMITS)
    .useValue(extra.rateLimits ?? RELAXED_RATE_LIMITS);
  for (const p of extra.providers ?? []) {
    builder = builder.overrideProvider(p.provide).useValue(p.useValue);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  setupApp(
    app,
    loadSecurityConfig({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:3000',
      ...env,
    }),
  );
  await app.init();
  return app;
}

/**
 * INF-20: registration answers 202 with no session and finishes after the
 * response. Registers, waits for that work, then signs in, so a test gets the
 * new owner's session (`res.body.data`) as before.
 */
/** Test fixture: sets a tenant's plan by slug (schema owner, no audit). */
export async function setTenantPlan(slug: string, plan: string): Promise<void> {
  const pool = ownerPool();
  try {
    await pool.query('UPDATE tenants SET plan = $2 WHERE slug = $1', [
      slug,
      plan,
    ]);
  } finally {
    await pool.end();
  }
}

export async function registerOwner(
  app: INestApplication,
  body: {
    tenantName: string;
    tenantSlug: string;
    name: string;
    email: string;
    password: string;
    privacyNoticeVersion?: string;
  },
  headers: Record<string, string> = {},
): Promise<request.Response> {
  await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .set(headers)
    .send({ privacyNoticeVersion: PRIVACY_NOTICE_VERSION, ...body })
    .expect(202);
  await app.get(AuthService).settled();
  // SUB-04: fixtures get the unlimited plan so suites are not bound by the
  // default plan's limits; plan-limit tests set their plan explicitly.
  await setTenantPlan(body.tenantSlug, 'business');
  return request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set(headers)
    .send({ email: body.email, password: body.password })
    .expect(200);
}
