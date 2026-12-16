import { Injectable } from '@nestjs/common';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';

/** Public member profile only; no credentials, sessions or foreign memberships. */
const PROFILE_FIELDS = {
  status: true,
  user: { select: { id: true, name: true, email: true, lastLoginAt: true } },
} as const;

export interface ActiveMembership {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
}

export interface LoginMembership extends ActiveMembership {
  active: boolean;
  tenantActive: boolean;
  /** Last status change, used to pick the most recent membership. */
  changedAt: Date;
}

/**
 * Data access for tenant_memberships. Tenant-scoped by the Prisma extension,
 * except findActiveForUser, which lists a user's stores across tenants.
 */
@Injectable()
export class MembershipsRepository {
  constructor(@InjectPrisma() private readonly prisma: TenantPrismaClient) {}

  /** OPS-04, tenant context: e-mails of the store's active owners. */
  async ownerEmails(): Promise<string[]> {
    const rows = await this.prisma.tenantMembership.findMany({
      where: {
        status: 'active',
        userRoles: { some: { role: { key: 'owner' } } },
      },
      select: { user: { select: { email: true } } },
      orderBy: { userId: 'asc' },
    });
    return rows.map((r) => r.user.email);
  }

  /** OPS-04: true when the user is an active owner of the current tenant. */
  async isOwner(userId: string): Promise<boolean> {
    const row = await this.prisma.tenantMembership.findFirst({
      where: {
        userId,
        status: 'active',
        userRoles: { some: { role: { key: 'owner' } } },
      },
      select: { userId: true },
    });
    return row !== null;
  }

  /** SUB-01: active members of the current tenant (plan usage). */
  countActive(db: PrismaTx = this.prisma): Promise<number> {
    return db.tenantMembership.count({ where: { status: 'active' } });
  }

  /**
   * System context: the user's active memberships in active tenants, ordered by
   * tenant name (login's default when last_tenant_id is not usable).
   */
  async findActiveForUser(userId: string): Promise<ActiveMembership[]> {
    const rows = await TenantContext.runAsSystem(() =>
      this.prisma.tenantMembership.findMany({
        where: {
          userId,
          status: 'active',
          tenant: { isActive: true, deletedAt: null },
        },
        select: { tenant: { select: { id: true, name: true, slug: true } } },
        orderBy: [{ tenant: { name: 'asc' } }, { tenantId: 'asc' }],
      }),
    );
    return rows.map(({ tenant }) => ({
      tenantId: tenant.id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
    }));
  }

  /**
   * System context: every membership of the user with its tenant's state, in one
   * query. Login derives the usable stores from it and, when none is usable,
   * the tenant to record the failed attempt in.
   */
  async findAllForUser(userId: string): Promise<LoginMembership[]> {
    const rows = await TenantContext.runAsSystem(() =>
      this.prisma.tenantMembership.findMany({
        where: { userId },
        select: {
          status: true,
          updatedAt: true,
          deactivatedAt: true,
          tenant: {
            select: {
              id: true,
              name: true,
              slug: true,
              isActive: true,
              deletedAt: true,
            },
          },
        },
        orderBy: [{ tenant: { name: 'asc' } }, { tenantId: 'asc' }],
      }),
    );
    return rows.map((r) => ({
      tenantId: r.tenant.id,
      tenantName: r.tenant.name,
      tenantSlug: r.tenant.slug,
      active: r.status === 'active',
      tenantActive: r.tenant.isActive && r.tenant.deletedAt === null,
      changedAt: r.deactivatedAt ?? r.updatedAt,
    }));
  }

  /**
   * OPS-05, system context: every membership of the user with its tenant and
   * tenant-level role keys, for the user's own personal data export. The query
   * filters by userId itself.
   */
  async exportForUser(userId: string) {
    const rows = await TenantContext.runAsSystem(() =>
      this.prisma.tenantMembership.findMany({
        where: { userId },
        select: {
          status: true,
          joinedAt: true,
          deactivatedAt: true,
          tenant: { select: { name: true, slug: true } },
          userRoles: { select: { role: { select: { name: true } } } },
        },
        orderBy: [{ joinedAt: 'asc' }, { tenantId: 'asc' }],
      }),
    );
    return rows.map((r) => ({
      tenantName: r.tenant.name,
      tenantSlug: r.tenant.slug,
      status: r.status,
      joinedAt: r.joinedAt,
      deactivatedAt: r.deactivatedAt,
      roles: r.userRoles.map((ur) => ur.role.name),
    }));
  }

  /**
   * OPS-05, system context, inside the caller's transaction: locks every
   * membership of the user (FOR UPDATE, tenant_id order) and returns the ids of
   * tenants (active or suspended, not deleted) where the user is an active
   * owner, so a suspended store reactivated later still has its owner. Ownership changes in
   * users.service lock the same rows, so the answer holds until commit.
   */
  async lockAllForUserAndFindOwned(
    tx: PrismaTx,
    userId: string,
  ): Promise<string[]> {
    return TenantContext.runAsSystem(async () => {
      await tx.$queryRaw`
        SELECT 1 FROM tenant_memberships
        WHERE user_id = ${userId}::uuid
        ORDER BY tenant_id
        FOR UPDATE`;
      const rows = await tx.$queryRaw<{ tenantId: string }[]>`
        SELECT m.tenant_id AS "tenantId"
        FROM tenant_memberships m
        JOIN tenants t ON t.id = m.tenant_id
        JOIN user_roles ur ON ur.tenant_id = m.tenant_id AND ur.user_id = m.user_id
        JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
        WHERE m.user_id = ${userId}::uuid
          AND m.status = 'active'
          AND r.key = 'owner'
          AND t.deleted_at IS NULL`;
      return rows.map((r) => r.tenantId);
    });
  }

  /**
   * OPS-05, system context, inside the caller's transaction: deactivates every
   * active membership of the user. The query filters by userId itself.
   * Returns the affected tenant ids.
   */
  async deactivateAllForUser(tx: PrismaTx, userId: string): Promise<string[]> {
    const rows = await TenantContext.runAsSystem(() =>
      tx.tenantMembership.updateManyAndReturn({
        where: { userId, status: 'active' },
        data: { status: 'inactive', deactivatedAt: new Date() },
        select: { tenantId: true },
      }),
    );
    return rows.map((r) => r.tenantId);
  }

  /** Tenant context: the membership with the member's public profile, or null. */
  get(tenantId: string, userId: string, db: PrismaTx = this.prisma) {
    return db.tenantMembership.findFirst({
      where: { tenantId, userId },
      select: {
        status: true,
        authVersion: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });
  }

  /** Tenant context: every member of the current tenant with the public profile. */
  listForTenant() {
    return this.prisma.tenantMembership.findMany({
      select: PROFILE_FIELDS,
      orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
    });
  }

  /** Tenant context: the same limited profile as the list, or null. */
  findForTenant(userId: string) {
    return this.prisma.tenantMembership.findFirst({
      where: { userId },
      select: PROFILE_FIELDS,
    });
  }

  /**
   * Inside a transaction: locks the memberships of `userIds` in the tenant
   * with FOR UPDATE, always in user_id order (no deadlock between two callers
   * locking overlapping sets), and returns their status. Users without a
   * membership in the tenant are absent. Concurrent writers to these rows wait
   * until the transaction ends, so a status read here stays true until then.
   * Row locks need raw SQL, which the extension allows only in system
   * context; the query filters by the given tenant itself.
   */
  async lockForUpdate(
    tx: PrismaTx,
    tenantId: string,
    userIds: string[],
  ): Promise<Map<string, 'active' | 'inactive'>> {
    const ids = [...new Set(userIds)].sort();
    const rows = await TenantContext.runAsSystem(
      () => tx.$queryRaw<{ user_id: string; status: 'active' | 'inactive' }[]>`
      SELECT user_id, status::text AS status
      FROM tenant_memberships
      WHERE tenant_id = ${tenantId}::uuid AND user_id = ANY(${ids}::uuid[])
      ORDER BY user_id
      FOR UPDATE`,
    );
    return new Map(rows.map((r) => [r.user_id, r.status]));
  }

  /** Tenant context, inside the caller's transaction (users module). */
  async setStatus(
    tx: PrismaTx,
    userId: string,
    status: 'active' | 'inactive',
  ): Promise<void> {
    const { count } = await tx.tenantMembership.updateMany({
      where: { userId },
      data: {
        status,
        deactivatedAt: status === 'inactive' ? new Date() : null,
      },
    });
    if (count !== 1) {
      throw new Error('Üyelik bulunamadı: durum değiştirilemedi');
    }
  }

  /**
   * Inside a transaction: the auth version of the user's membership in the
   * tenant when the membership is active and the tenant is active, else null.
   * The membership row is held with FOR SHARE until the transaction ends, so
   * a concurrent deactivation either commits first (null here) or waits.
   * Row locks need raw SQL, which the extension allows only in system
   * context; the query filters by the given tenant itself.
   */
  async lockActive(
    tx: PrismaTx,
    tenantId: string,
    userId: string,
  ): Promise<number | null> {
    const rows = await TenantContext.runAsSystem(
      () => tx.$queryRaw<{ auth_version: number }[]>`
      SELECT m.auth_version
      FROM tenant_memberships m
      JOIN tenants t ON t.id = m.tenant_id
      WHERE m.tenant_id = ${tenantId}::uuid AND m.user_id = ${userId}::uuid
        AND m.status = 'active' AND t.is_active AND t.deleted_at IS NULL
      FOR SHARE OF m`,
    );
    return rows[0]?.auth_version ?? null;
  }

  /**
   * Per-request session check (JwtAuthGuard): the membership's status, its
   * auth_version and whether its tenant and the global user are active (not
   * deactivated, not soft-deleted), in one primary-key lookup joined to
   * tenants and users. Null when the user has no membership in the tenant.
   * Raw SQL runs only in system context; the query filters by the given
   * tenant itself.
   */
  async sessionState(
    tenantId: string,
    userId: string,
  ): Promise<{
    usable: boolean;
    authVersion: number;
    needsTwoFactor: boolean;
  } | null> {
    const rows = await TenantContext.runAsSystem(
      () => this.prisma.$queryRaw<
        { usable: boolean; auth_version: number; needs_two_factor: boolean }[]
      >`
      SELECT (m.status = 'active' AND t.is_active AND t.deleted_at IS NULL
              AND u.is_active AND u.deleted_at IS NULL) AS usable,
             m.auth_version,
             (t.require_2fa_for_admins AND NOT u.totp_enabled AND EXISTS (
                SELECT 1 FROM user_roles ur
                JOIN roles r ON r.id = ur.role_id
                WHERE ur.tenant_id = m.tenant_id AND ur.user_id = m.user_id
                  AND r.key IN ('owner', 'admin'))) AS needs_two_factor
      FROM tenant_memberships m
      JOIN tenants t ON t.id = m.tenant_id
      JOIN users u ON u.id = m.user_id
      WHERE m.tenant_id = ${tenantId}::uuid AND m.user_id = ${userId}::uuid`,
    );
    const row = rows[0];
    return row
      ? {
          usable: row.usable,
          authVersion: row.auth_version,
          needsTwoFactor: row.needs_two_factor,
        }
      : null;
  }

  /**
   * Tenant context, inside the caller's transaction: invalidates every access
   * token of this membership (the guard answers TOKEN_STALE or, when the
   * membership is no longer active, SESSION_REVOKED). Refresh tokens are not
   * touched; callers that end sessions revoke them separately.
   */
  async bumpAuthVersion(
    tx: PrismaTx,
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const { count } = await tx.tenantMembership.updateMany({
      where: { tenantId, userId },
      data: { authVersion: { increment: 1 } },
    });
    if (count !== 1) {
      throw new Error('Üyelik bulunamadı: auth_version artırılamadı');
    }
  }

  /**
   * System context, inside the caller's transaction (refresh token reuse):
   * bumps auth_version on every membership of the user in every tenant, active
   * or not, so every access token of the user is refused on its next request.
   * The query filters by userId itself. Returns the affected tenant ids.
   */
  async bumpAuthVersionForUser(
    tx: PrismaTx,
    userId: string,
  ): Promise<string[]> {
    const rows = await TenantContext.runAsSystem(() =>
      tx.tenantMembership.updateManyAndReturn({
        where: { userId },
        data: { authVersion: { increment: 1 } },
        select: { tenantId: true },
      }),
    );
    return rows.map((r) => r.tenantId);
  }

  /**
   * Tenant context: the current tenant's membership of the account with this
   * e-mail, or null. Members of other tenants are never visible here.
   */
  findByEmail(email: string, db: PrismaTx = this.prisma) {
    return db.tenantMembership.findFirst({
      where: { user: { email } },
      select: { userId: true, status: true },
    });
  }

  /** Tenant context: adds the user to the current tenant as an active member. */
  create(db: PrismaTx, userId: string) {
    return db.tenantMembership.create({
      data: { userId, tenantId: TenantContext.requireTenantId() },
      select: { authVersion: true },
    });
  }
}
