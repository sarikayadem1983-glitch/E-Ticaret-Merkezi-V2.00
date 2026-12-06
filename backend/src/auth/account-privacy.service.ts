import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MembershipsRepository } from '../memberships/memberships.repository.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { AccountsService } from './accounts.service.js';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import { AuthRepository } from './auth.repository.js';
import { RETENTION_PERIODS } from '../legal/retention.js';
import { PRIVACY_NOTICE_VERSION } from '../legal/privacy-notice.js';

const MODULE = 'auth';

/**
 * OPS-05 (KVKK m.11): the signed-in user's rights over their own account data.
 * Only ever acts on the caller's own user id; there is no admin variant here.
 * End-customer (alıcı) data is erased per customer in the customers module.
 */
@Injectable()
export class AccountPrivacyService {
  private readonly logger = new Logger(AccountPrivacyService.name);

  constructor(
    private readonly accounts: AccountsService,
    private readonly memberships: MembershipsRepository,
    private readonly repository: AuthRepository,
    private readonly audit: AuditService,
    private readonly limits: AuthRateLimitService,
  ) {}

  /**
   * The user's personal data held about their account, as JSON. Audited as
   * PII_READ in the current tenant. No password hash, tokens or other users.
   */
  async exportOwnData(userId: string) {
    const [profile, memberships] = await Promise.all([
      this.accounts.exportProfile(userId),
      this.memberships.exportForUser(userId),
    ]);
    await this.audit.record({
      action: 'PII_READ',
      module: MODULE,
      entityType: 'PersonalDataExport',
      entityId: userId,
    });
    return {
      generatedAt: new Date().toISOString(),
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      profile,
      memberships,
      retentionPeriods: RETENTION_PERIODS,
    };
  }

  /**
   * Erases the caller's account after re-checking the password. Refused while
   * the user is an active owner of a live store (transfer ownership or close
   * the store first), so no store is left without an owner. In one system
   * transaction: memberships deactivated, every session ended, personal data
   * replaced. Audit rows keep only the user id, so the audit chain stays intact.
   */
  async eraseOwnAccount(userId: string, password: string): Promise<void> {
    await this.limits.beforeErasure(userId);
    const account = await this.accounts.findById(userId);
    if (!(await this.accounts.verifyPassword(account, password))) {
      throw new ForbiddenException({
        code: 'INVALID_PASSWORD',
        message: 'Şifre hatalı',
      });
    }

    const unusableHash = await this.accounts.unusableHash();
    const tenantIds = await TenantContext.runAsSystem(() =>
      this.repository.prisma.$transaction(async (tx) => {
        await this.repository.lockUser(tx, userId);
        const owned = await this.memberships.lockAllForUserAndFindOwned(
          tx,
          userId,
        );
        if (owned.length > 0) {
          throw new ConflictException({
            code: 'OWNER_CANNOT_ERASE',
            message:
              'Mağaza sahibi olduğunuz sürece hesabınız silinemez. Önce sahipliği devredin veya mağazayı kapatın.',
          });
        }
        const deactivated = await this.memberships.deactivateAllForUser(
          tx,
          userId,
        );
        const bumped = await this.memberships.bumpAuthVersionForUser(
          tx,
          userId,
        );
        const revoked = await this.repository.revokeAllForUserEverywhere(
          tx,
          userId,
        );
        if (!(await this.accounts.anonymize(tx, userId, unusableHash))) {
          return []; // Already erased (double submit): nothing new to audit.
        }
        // A membership created after the lock (concurrent invitation accept)
        // must not stay active on the erased account.
        const late = await this.memberships.deactivateAllForUser(tx, userId);
        return [
          ...new Set([
            ...deactivated,
            ...late,
            ...bumped,
            ...revoked.map((r) => r.tenantId),
          ]),
        ];
      }),
    );

    // After commit, like token reuse: one row per affected store. No personal
    // data in the row; an audit failure is logged and does not undo erasure.
    for (const tenantId of tenantIds) {
      try {
        await TenantContext.run(tenantId, () =>
          this.audit.record({
            action: 'PII_ERASED',
            module: MODULE,
            entityType: 'User',
            entityId: userId,
            after: { erased: true },
            actorUserId: userId,
          }),
        );
      } catch (error) {
        this.logger.error(
          `PII_ERASED audit kaydı yazılamadı (tenant ${tenantId}): ${(error as Error).name}`,
        );
      }
    }
  }
}
