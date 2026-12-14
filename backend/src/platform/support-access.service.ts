import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { AccountsService } from '../auth/accounts.service.js';
import { AuthRateLimitService } from '../auth/auth-rate-limit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { TwoFactorService } from '../auth/two-factor.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import type { AuditAction } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { MembershipsRepository } from '../memberships/memberships.repository.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { PlatformAdminService } from './platform-admin.service.js';
import {
  SUPPORT_PAGE_SIZE,
  type SupportView,
  SupportViewsRepository,
} from './support-views.repository.js';

/** An unanswered request lapses after this long. */
export const REQUEST_TTL_MS = 24 * 60 * 60_000;
const LIST_LIMIT = 50;

const GRANT_FIELDS = {
  id: true,
  tenantId: true,
  reason: true,
  minutes: true,
  status: true,
  approvedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

interface GrantRow {
  status: string;
  createdAt: Date;
  expiresAt: Date | null;
}

/** The stored status, or `expired` once the time is up. No timer is involved. */
function effective<T extends GrantRow>(grant: T, now = Date.now()): T {
  const lapsed =
    (grant.status === 'pending' &&
      grant.createdAt.getTime() + REQUEST_TTL_MS <= now) ||
    (grant.status === 'approved' && (grant.expiresAt?.getTime() ?? 0) <= now);
  return lapsed ? { ...grant, status: 'expired' } : grant;
}

const noGrant = () => new NotFoundException('Erişim talebi bulunamadı');
const refused = () =>
  new ForbiddenException({
    code: 'SUPPORT_ACCESS_REFUSED',
    message: 'Bu mağaza için geçerli destek erişimi yok',
  });

/**
 * OPS-04: support access. The operator asks, the store's owner approves with
 * their password, the access ends by itself and reads only. No store token is
 * ever issued to the operator.
 */
@Injectable()
export class SupportAccessService {
  private readonly logger = new Logger('Platform');

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly admins: PlatformAdminService,
    private readonly views: SupportViewsRepository,
    private readonly audit: AuditService,
    private readonly tenants: TenantsService,
    private readonly memberships: MembershipsRepository,
    private readonly accounts: AccountsService,
    private readonly twoFactor: TwoFactorService,
    private readonly limits: AuthRateLimitService,
    private readonly mail: MailService,
  ) {}

  // The operator's side.

  async request(
    adminId: string,
    tenantId: string,
    reason: string,
    minutes: number,
  ) {
    const { grant, owners } = await TenantContext.run(tenantId, async () => {
      if ((await this.tenants.plan(this.prisma, tenantId)) === null) {
        throw new NotFoundException('Mağaza bulunamadı');
      }
      const owners = await this.memberships.ownerEmails();
      const grant = await this.prisma.$transaction(async (tx) => {
        // Locks the store row, so two parallel requests cannot both find none
        // open. Only a live row matches: a suspension that commits first wins
        // and is never written over.
        const { count } = await tx.tenant.updateMany({
          where: { id: tenantId, isActive: true, deletedAt: null },
          data: { isActive: true },
        });
        if (count !== 1) {
          throw new ConflictException({
            code: 'STORE_SUSPENDED',
            message: 'Askıdaki mağazaya destek erişimi istenemez',
          });
        }
        const previous = await tx.supportAccessGrant.findMany({
          where: { adminId, status: { in: ['pending', 'approved'] } },
          select: GRANT_FIELDS,
        });
        if (previous.some((g) => effective(g).status !== 'expired')) {
          throw new ConflictException({
            code: 'SUPPORT_REQUEST_OPEN',
            message: 'Bu mağaza için açık bir talebiniz var',
          });
        }
        const created = await tx.supportAccessGrant.create({
          data: {
            id: randomUUID(),
            tenantId,
            adminId,
            reason,
            minutes,
          },
          select: GRANT_FIELDS,
        });
        await this.storeAudit(
          'CREATE',
          created.id,
          { platformAdminId: adminId, reason, minutes },
          false,
          tx,
        );
        await this.admins.record(
          'support_requested',
          adminId,
          { tenantId, grantId: created.id, reason },
          tx,
        );
        return created;
      });
      return { grant, owners };
    });
    await this.tellOwners(
      owners,
      'Destek erişimi talebi',
      `Platform desteği mağazanız için salt okunur erişim istedi. Gerekçe: ${reason}\nSüre: ${minutes} dakika. Onaylamadığınız sürece erişim açılmaz. Panelde "Destek erişimi" sayfasından onaylayın veya reddedin.`,
    );
    return grant;
  }

  /** The operator's own requests, newest first, across stores. */
  async mine(adminId: string) {
    const rows = await TenantContext.runAsSystem(() =>
      this.prisma.supportAccessGrant.findMany({
        where: { adminId },
        select: {
          ...GRANT_FIELDS,
          tenant: { select: { name: true, slug: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_LIMIT,
      }),
    );
    await this.admins.record('support_listed', adminId);
    return rows.map((r) => effective(r));
  }

  /**
   * One read of the store. The grant is checked on every call and the read is
   * written to the store's audit log first: no record, no data.
   */
  async read(
    adminId: string,
    grantId: string,
    view: SupportView,
    page: number,
  ) {
    // Only to learn which store the grant is for; no store data is read here.
    const found = await TenantContext.runAsSystem(() =>
      this.prisma.supportAccessGrant.findFirst({
        where: { id: grantId, adminId },
        select: { tenantId: true },
      }),
    );
    if (!found) {
      await this.admins.record('support_read_refused', adminId, { grantId });
      throw noGrant();
    }
    const { tenantId } = found;

    return TenantContext.run(tenantId, async () => {
      try {
        await this.assertOpen(this.prisma, grantId, adminId, tenantId);
      } catch (error) {
        await this.admins.record('support_read_refused', adminId, {
          tenantId,
          grantId,
          view,
        });
        throw error;
      }
      await this.prisma.$transaction(async (tx) => {
        await this.audit.record(
          {
            action: 'PII_READ',
            module: 'platform',
            entityType: 'SupportAccess',
            entityId: grantId,
            actorUserId: null,
            origin: false,
            after: { platformAdminId: adminId, view, page },
          },
          tx,
        );
        await this.admins.record(
          'support_read',
          adminId,
          { tenantId, grantId, view },
          tx,
        );
      });
      return this.views.readOnly(async (tx) => {
        // Checked again where the data is read: a revoke in between wins.
        await this.assertOpen(tx, grantId, adminId, tenantId);
        return {
          data: await this.views.read(tx, view, tenantId, page),
          meta: { view, page, perPage: SUPPORT_PAGE_SIZE },
        };
      });
    });
  }

  // The store owner's side: the tenant is already bound by the store session.

  async list(user: AuthUser) {
    await this.assertOwner(user);
    const rows = await this.prisma.supportAccessGrant.findMany({
      select: GRANT_FIELDS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_LIMIT,
    });
    return rows.map((r) => effective(r));
  }

  /** The clock starts here. Needs the owner's password, and 2FA code if on. */
  async approve(
    user: AuthUser,
    grantId: string,
    password: string,
    code: string | undefined,
  ) {
    await this.assertOwner(user);
    try {
      await this.confirmOwner(user.sub, password, code);
    } catch (error) {
      // The owner must be able to see that someone tried with their session.
      if (error instanceof ForbiddenException) {
        await this.audit.record({
          action: 'UPDATE',
          module: 'platform',
          entityType: 'SupportAccess',
          entityId: grantId,
          after: { approvalRefused: true },
        });
      }
      throw error;
    }
    const owners = await this.memberships.ownerEmails();
    const grant = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.supportAccessGrant.findFirst({
        where: { id: grantId },
        select: GRANT_FIELDS,
      });
      if (!pending) throw noGrant();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + pending.minutes * 60_000);
      const { count } = await tx.supportAccessGrant.updateMany({
        where: {
          id: grantId,
          status: 'pending',
          createdAt: { gt: new Date(now.getTime() - REQUEST_TTL_MS) },
        },
        data: {
          status: 'approved',
          decidedBy: user.sub,
          approvedAt: now,
          expiresAt,
        },
      });
      if (count !== 1) throw this.closed();
      await this.storeAudit(
        'UPDATE',
        grantId,
        { status: 'approved', expiresAt },
        true,
        tx,
      );
      return { ...pending, status: 'approved', approvedAt: now, expiresAt };
    });
    await this.tellOwners(
      owners,
      'Destek erişimi onaylandı',
      `Salt okunur destek erişimi ${grant.minutes} dakika için açıldı. İstediğiniz an panelden iptal edebilirsiniz.`,
    );
    return grant;
  }

  async reject(user: AuthUser, grantId: string) {
    await this.close(user, grantId, 'pending', 'rejected');
  }

  async revoke(user: AuthUser, grantId: string) {
    await this.close(user, grantId, 'approved', 'revoked');
  }

  private async close(
    user: AuthUser,
    grantId: string,
    from: 'pending' | 'approved',
    status: 'rejected' | 'revoked',
  ): Promise<void> {
    await this.assertOwner(user);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.supportAccessGrant.updateMany({
        where: { id: grantId, status: from },
        data: { status, decidedBy: user.sub, revokedAt: new Date() },
      });
      if (count !== 1) throw this.closed();
      await this.storeAudit('UPDATE', grantId, { status }, true, tx);
    });
  }

  private closed() {
    return new ConflictException({
      code: 'SUPPORT_REQUEST_CLOSED',
      message: 'Talep artık bu işleme açık değil',
    });
  }

  private async assertOwner(user: AuthUser): Promise<void> {
    if (!(await this.memberships.isOwner(user.sub))) {
      throw new ForbiddenException('Bu işlem yalnız mağaza sahibine açık');
    }
  }

  /** A stolen session alone cannot open the store to support. */
  private async confirmOwner(
    userId: string,
    password: string,
    code: string | undefined,
  ): Promise<void> {
    await this.limits.beforeTwoFactorAction(userId);
    const account = await this.accounts.findById(userId);
    if (!(await this.accounts.verifyPassword(account, password))) {
      // 403, not 401: the session is fine, only the confirmation was refused.
      throw new ForbiddenException({
        code: 'PASSWORD_REFUSED',
        message: 'Parola hatalı',
      });
    }
    if (!(await this.twoFactor.isEnabled(userId))) return;
    if (!code) {
      throw new ForbiddenException({
        code: 'TWO_FACTOR_CODE_REQUIRED',
        message: 'Doğrulama kodu gerekli',
      });
    }
    try {
      await this.twoFactor.verifyAndConsumeCode(userId, code);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      // As for the password: a wrong code must not look like an ended session.
      throw new ForbiddenException({
        code: 'INVALID_TWO_FACTOR_CODE',
        message: 'Doğrulama kodu geçersiz',
      });
    }
  }

  private async isLive(db: PrismaTx, tenantId: string): Promise<boolean> {
    const row = await db.tenant.findFirst({
      where: { id: tenantId, isActive: true, deletedAt: null },
      select: { id: true },
    });
    return row !== null;
  }

  private async assertOpen(
    db: PrismaTx,
    grantId: string,
    adminId: string,
    tenantId: string,
  ): Promise<void> {
    const grant = await db.supportAccessGrant.findFirst({
      where: {
        id: grantId,
        adminId,
        status: 'approved',
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!grant || !(await this.isLive(db, tenantId))) throw refused();
  }

  /** `ownRequest` false: written by the operator, so no address or browser. */
  private storeAudit(
    action: AuditAction,
    grantId: string,
    after: Record<string, unknown>,
    ownRequest: boolean,
    tx: PrismaTx,
  ) {
    return this.audit.record(
      {
        action,
        module: 'platform',
        entityType: 'SupportAccess',
        entityId: grantId,
        ...(ownRequest ? {} : { actorUserId: null, origin: false }),
        after,
      },
      tx,
    );
  }

  /** The action stands even when the e-mail cannot be sent. */
  private async tellOwners(to: string[], subject: string, text: string) {
    const escaped = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    for (const address of to) {
      try {
        await this.mail.send({
          to: address,
          subject,
          text,
          html: `<p>${escaped.replaceAll('\n', '<br>')}</p>`,
        });
      } catch {
        this.logger.warn('Mağaza sahibine e-posta gönderilemedi');
      }
    }
  }
}
