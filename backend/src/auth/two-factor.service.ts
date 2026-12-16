import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { verify as verifyPassword } from '@node-rs/argon2';
import { MailService } from '../mail/mail.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  buildOtpAuthUrl,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from './totp.engine.js';
import type { AuthUser } from './decorators.js';

const MODULE = 'auth';

@Injectable()
export class TwoFactorService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private readonly logger = new Logger(TwoFactorService.name);

  private keyMaterial(): string {
    const dedicated = this.config.get<string>('TOTP_ENCRYPTION_KEY') ?? '';
    const production = this.config.get<string>('NODE_ENV') === 'production';
    if (production) {
      if (dedicated.length < 32) {
        throw new Error(
          "Production'da TOTP_ENCRYPTION_KEY en az 32 karakter olmalıdır",
        );
      }
      return dedicated;
    }
    const key = dedicated || this.config.get<string>('JWT_ACCESS_SECRET') || '';
    if (key.length < 32) {
      throw new Error('TOTP şifreleme anahtarı yapılandırılmamış');
    }
    return key;
  }

  /** Checks whether ANY active tenant where this user is owner/admin enforces 2FA. */
  private async isRequiredByAnyActiveTenantPolicy(
    userId: string,
  ): Promise<boolean> {
    const memberships = await TenantContext.runAsSystem(() =>
      this.prisma.tenantMembership.findMany({
        where: {
          userId,
          status: 'active',
          tenant: {
            isActive: true,
            deletedAt: null,
            require2faForAdmins: true,
          },
        },
        select: { tenantId: true },
      }),
    );
    if (memberships.length === 0) return false;
    const enforcedTenantIds = memberships.map((m) => m.tenantId);
    const adminRole = await TenantContext.runAsSystem(() =>
      this.prisma.userRole.findFirst({
        where: {
          userId,
          tenantId: { in: enforcedTenantIds },
          role: { key: { in: ['owner', 'admin'] } },
        },
        select: { roleId: true },
      }),
    );
    return adminRole !== null;
  }

  private async isTenantAdmin(
    tenantId: string,
    userId: string,
  ): Promise<boolean> {
    const roles = await this.prisma.userRole.findMany({
      where: { tenantId, userId },
      select: { role: { select: { key: true } } },
    });
    return roles.some((r) => r.role.key === 'owner' || r.role.key === 'admin');
  }

  async getStatus(user: AuthUser) {
    const [account, remainingRecoveryCodes, tenant, isAdmin] =
      await Promise.all([
        TenantContext.runAsSystem(() =>
          this.prisma.user.findUniqueOrThrow({
            where: { id: user.sub },
            select: { totpEnabled: true, totpVerifiedAt: true },
          }),
        ),
        TenantContext.runAsSystem(() =>
          this.prisma.userRecoveryCode.count({
            where: { userId: user.sub, usedAt: null },
          }),
        ),
        TenantContext.runAsSystem(() =>
          this.prisma.tenant.findUniqueOrThrow({
            where: { id: user.tid },
            select: { require2faForAdmins: true },
          }),
        ),
        this.isTenantAdmin(user.tid, user.sub),
      ]);

    return {
      enabled: account.totpEnabled,
      verifiedAt: account.totpVerifiedAt?.toISOString() ?? null,
      remainingRecoveryCodes,
      tenantRequire2faForAdmins: tenant.require2faForAdmins,
      requiredByPolicy: tenant.require2faForAdmins && isAdmin,
    };
  }

  /** Generates a new TOTP secret and stores it encrypted with totpEnabled=false until confirmed. */
  async setup(user: AuthUser, password: string) {
    const account = await TenantContext.runAsSystem(() =>
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.sub },
        select: {
          id: true,
          email: true,
          totpEnabled: true,
          passwordHash: true,
        },
      }),
    );
    // OPS-07: a hijacked session alone must not enrol an authenticator.
    if (!(await verifyPassword(account.passwordHash, password))) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Parola hatalı',
      });
    }

    if (account.totpEnabled) {
      throw new ConflictException({
        code: 'TWO_FACTOR_ALREADY_ENABLED',
        message: 'İki adımlı doğrulama zaten aktif',
      });
    }

    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, this.keyMaterial());

    await TenantContext.runAsSystem(() =>
      this.prisma.user.update({
        where: { id: account.id },
        data: {
          totpSecretEncrypted: encrypted,
          totpEnabled: false,
          totpLastUsedStep: null,
        },
      }),
    );

    return {
      secret,
      otpauthUrl: buildOtpAuthUrl(account.email, secret),
    };
  }

  /** Confirms the TOTP enrollment, enables 2FA, and returns one-time plaintext recovery codes. */
  async confirm(user: AuthUser, code: string) {
    const key = this.keyMaterial();

    const { recoveryCodes, owner } = await TenantContext.runAsSystem(() =>
      this.prisma.$transaction(async (tx) => {
        const account = await tx.user.findUniqueOrThrow({
          where: { id: user.sub },
          select: {
            id: true,
            email: true,
            name: true,
            totpEnabled: true,
            totpSecretEncrypted: true,
          },
        });

        if (account.totpEnabled) {
          throw new ConflictException({
            code: 'TWO_FACTOR_ALREADY_ENABLED',
            message: 'İki adımlı doğrulama zaten aktif',
          });
        }
        if (!account.totpSecretEncrypted) {
          throw new UnprocessableEntityException({
            code: 'TWO_FACTOR_NOT_INITIALIZED',
            message: 'Önce 2FA kurulumunu (/auth/2fa/setup) başlatın',
          });
        }

        const secret = decryptTotpSecret(account.totpSecretEncrypted, key);
        const matchedStep = verifyTotpCode(secret, code);
        if (matchedStep === null) {
          throw new UnauthorizedException({
            code: 'INVALID_TWO_FACTOR_CODE',
            message: 'Doğrulama kodu geçersiz veya süresi dolmuş',
          });
        }

        const claimed = await tx.user.updateMany({
          where: { id: account.id, totpEnabled: false },
          data: {
            totpEnabled: true,
            totpVerifiedAt: new Date(),
            totpLastUsedStep: matchedStep,
          },
        });
        if (claimed.count === 0) {
          throw new ConflictException({
            code: 'TWO_FACTOR_ALREADY_ENABLED',
            message: 'İki adımlı doğrulama zaten aktif',
          });
        }

        const plainCodes = generateRecoveryCodes();
        await tx.userRecoveryCode.deleteMany({ where: { userId: account.id } });
        await tx.userRecoveryCode.createMany({
          data: plainCodes.map((c) => ({
            id: randomUUID(),
            userId: account.id,
            codeHash: hashRecoveryCode(c, key),
          })),
        });

        return {
          recoveryCodes: plainCodes,
          owner: { email: account.email, name: account.name },
        };
      }),
    );

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'TwoFactor',
      entityId: user.sub,
      actorUserId: user.sub,
      after: {
        totpEnabled: true,
        recoveryCodesGenerated: recoveryCodes.length,
      },
    });
    this.notifyEnabled(owner);

    return {
      enabled: true,
      recoveryCodes,
    };
  }

  /**
   * OPS-07: tells the account owner, so an enrolment made with a stolen
   * password is noticed. Not awaited: a mail problem must not fail the request.
   */
  private notifyEnabled(to: { email: string; name: string }): void {
    const name = to.name
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const body =
      'Hesabınızda iki adımlı doğrulama az önce açıldı. Bunu siz yapmadıysanız hemen parolanızı sıfırlayın ve mağaza sahibine haber verin.';
    this.mail
      .send({
        to: to.email,
        subject: 'İki adımlı doğrulama açıldı',
        text: `Merhaba ${to.name},\n\n${body}`,
        html: `<p>Merhaba ${name},</p><p>${body}</p>`,
      })
      .catch((error: Error) =>
        this.logger.error(`2FA notice could not be sent: ${error.name}`),
      );
  }

  /** Whether the account asks for a second factor. */
  async isEnabled(userId: string): Promise<boolean> {
    const account = await TenantContext.runAsSystem(() =>
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { totpEnabled: true },
      }),
    );
    return account?.totpEnabled === true;
  }

  /** Verifies a TOTP or single-use recovery code for an active 2FA user (atomic replay/reuse protection). */
  async verifyAndConsumeCode(
    userId: string,
    code: string,
    options: { allowRecoveryCode?: boolean } = {},
  ): Promise<{ method: 'totp' | 'recovery_code' }> {
    const allowRecoveryCode = options.allowRecoveryCode ?? true;
    const key = this.keyMaterial();

    return TenantContext.runAsSystem(() =>
      this.prisma.$transaction(async (tx) => {
        const account = await tx.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            totpEnabled: true,
            totpSecretEncrypted: true,
            totpLastUsedStep: true,
          },
        });

        if (!account || !account.totpEnabled || !account.totpSecretEncrypted) {
          throw new UnauthorizedException({
            code: 'INVALID_TWO_FACTOR_CODE',
            message: 'Doğrulama kodu geçersiz',
          });
        }

        const secret = decryptTotpSecret(account.totpSecretEncrypted, key);
        const matchedStep = verifyTotpCode(secret, code, {
          lastUsedStep: account.totpLastUsedStep,
        });

        if (matchedStep !== null) {
          // Atomic replay guard against concurrent submissions with the same TOTP step
          const claimed = await tx.user.updateMany({
            where: {
              id: account.id,
              totpEnabled: true,
              OR: [
                { totpLastUsedStep: null },
                { totpLastUsedStep: { lt: matchedStep } },
              ],
            },
            data: { totpLastUsedStep: matchedStep },
          });
          if (claimed.count === 1) {
            return { method: 'totp' as const };
          }
          throw new UnauthorizedException({
            code: 'INVALID_TWO_FACTOR_CODE',
            message: 'Bu doğrulama kodu daha önce kullanıldı',
          });
        }

        // Fallback: check single-use recovery code atomically (only when allowed)
        if (allowRecoveryCode) {
          const digest = hashRecoveryCode(code, key);
          const claimedRecovery = await tx.userRecoveryCode.updateMany({
            where: {
              userId: account.id,
              codeHash: digest,
              usedAt: null,
            },
            data: { usedAt: new Date() },
          });
          if (claimedRecovery.count === 1) {
            return { method: 'recovery_code' as const };
          }
        }

        throw new UnauthorizedException({
          code: 'INVALID_TWO_FACTOR_CODE',
          message: 'Doğrulama kodu geçersiz veya süresi dolmuş',
        });
      }),
    );
  }

  /** Disables 2FA after re-verifying password + current 2FA code, unless required by ANY active tenant policy. */
  async disable(user: AuthUser, password: string, code: string) {
    const [account, requiredByAnyPolicy] = await Promise.all([
      TenantContext.runAsSystem(() =>
        this.prisma.user.findUniqueOrThrow({
          where: { id: user.sub },
          select: { id: true, passwordHash: true, totpEnabled: true },
        }),
      ),
      this.isRequiredByAnyActiveTenantPolicy(user.sub),
    ]);

    if (!account.totpEnabled) {
      throw new ConflictException({
        code: 'TWO_FACTOR_NOT_ENABLED',
        message: 'İki adımlı doğrulama zaten kapalı',
      });
    }

    if (requiredByAnyPolicy) {
      throw new ForbiddenException({
        code: 'TWO_FACTOR_REQUIRED_BY_POLICY',
        message:
          'Mağaza güvenlik politikası gereği yöneticiler iki adımlı doğrulamayı kapatamaz',
      });
    }

    const passwordOk = await verifyPassword(account.passwordHash, password);
    if (!passwordOk) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Parola hatalı',
      });
    }

    await this.verifyAndConsumeCode(user.sub, code);

    await TenantContext.runAsSystem(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.userRecoveryCode.deleteMany({ where: { userId: account.id } });
        await tx.user.update({
          where: { id: account.id },
          data: {
            totpEnabled: false,
            totpSecretEncrypted: null,
            totpVerifiedAt: null,
            totpLastUsedStep: null,
          },
        });
      }),
    );

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'TwoFactor',
      entityId: user.sub,
      actorUserId: user.sub,
      before: { totpEnabled: true },
      after: { totpEnabled: false },
    });

    return { enabled: false };
  }

  /** Regenerates 10 fresh recovery codes after verifying password + current TOTP code. */
  async regenerateRecoveryCodes(
    user: AuthUser,
    password: string,
    code: string,
  ) {
    const key = this.keyMaterial();
    const account = await TenantContext.runAsSystem(() =>
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.sub },
        select: { id: true, passwordHash: true, totpEnabled: true },
      }),
    );

    if (!account.totpEnabled) {
      throw new ConflictException({
        code: 'TWO_FACTOR_NOT_ENABLED',
        message: 'Kurtarma kodu yenilemek için önce 2FA aktif olmalıdır',
      });
    }

    const passwordOk = await verifyPassword(account.passwordHash, password);
    if (!passwordOk) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Parola hatalı',
      });
    }

    await this.verifyAndConsumeCode(user.sub, code, {
      allowRecoveryCode: false,
    });

    const plainCodes = generateRecoveryCodes();
    await TenantContext.runAsSystem(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.userRecoveryCode.deleteMany({ where: { userId: account.id } });
        await tx.userRecoveryCode.createMany({
          data: plainCodes.map((c) => ({
            id: randomUUID(),
            userId: account.id,
            codeHash: hashRecoveryCode(c, key),
          })),
        });
      }),
    );

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'TwoFactor',
      entityId: user.sub,
      actorUserId: user.sub,
      after: { recoveryCodesRegenerated: plainCodes.length },
    });

    return { recoveryCodes: plainCodes };
  }

  /** Enables or disables the tenant-level "require 2FA for owners/admins" policy. */
  async updatePolicy(user: AuthUser, require2faForAdmins: boolean) {
    if (require2faForAdmins) {
      const account = await TenantContext.runAsSystem(() =>
        this.prisma.user.findUniqueOrThrow({
          where: { id: user.sub },
          select: { totpEnabled: true },
        }),
      );
      if (!account.totpEnabled) {
        throw new UnprocessableEntityException({
          code: 'TWO_FACTOR_SETUP_REQUIRED',
          message:
            'Yönetici 2FA zorunluluğunu açmadan önce kendi hesabınızda 2FA kurulumunu tamamlamalısınız',
        });
      }
    }

    const before = await TenantContext.runAsSystem(() =>
      this.prisma.tenant.findUniqueOrThrow({
        where: { id: user.tid },
        select: { require2faForAdmins: true },
      }),
    );

    await TenantContext.runAsSystem(() =>
      this.prisma.tenant.update({
        where: { id: user.tid },
        data: { require2faForAdmins },
      }),
    );

    await this.audit.record({
      action: 'UPDATE',
      module: 'tenants',
      entityType: 'Tenant',
      entityId: user.tid,
      actorUserId: user.sub,
      before: { require2faForAdmins: before.require2faForAdmins },
      after: { require2faForAdmins },
    });

    return { require2faForAdmins };
  }
}
