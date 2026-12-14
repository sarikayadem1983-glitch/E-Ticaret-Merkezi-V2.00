import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  verifyTotpCode,
} from '../auth/totp.engine.js';
import { RequestContext } from '../common/request-context.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { ipBucket } from '../rate-limit/client-key.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface PlatformAdminIdentity {
  id: string;
  email: string;
}

const AUDIENCE = 'platform';
const SESSION_SECONDS = 15 * 60;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const MIN_PASSWORD = 16;
const IP_LIMIT = { limit: 30, windowMs: 60_000 };
const MAX_PASSWORD = 128; // same cap as the login DTO
/** Every refusal takes at least this long, so timing does not reveal accounts. */
const FAILURE_MS = 500;

/** Not 401: the session is fine, only the confirmation was refused. */
const badCode = () =>
  new ForbiddenException({
    code: 'PLATFORM_CODE_REFUSED',
    message: 'Doğrulama kodu kabul edilmedi',
  });

/** One answer for every reason, so the endpoint tells an attacker nothing. */
const failed = () =>
  new UnauthorizedException({
    code: 'PLATFORM_LOGIN_FAILED',
    message: 'Giriş yapılamadı',
  });
const noSession = () =>
  new UnauthorizedException({
    code: 'PLATFORM_SESSION_INVALID',
    message: 'Oturum geçersiz',
  });

/**
 * OPS-04: platform operators. They are not users: own table, own secret, own
 * short sessions, mandatory TOTP, created only from the server (CLI).
 */
@Injectable()
export class PlatformAdminService implements OnModuleInit {
  private readonly logger = new Logger('Platform');
  private readonly jwt = new JwtService();
  private dummyHash: Promise<string> | undefined;

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly config: ConfigService,
    private readonly limiter: RateLimiterService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Built at start-up so the first unknown e-mail is not slower than the rest.
    this.dummyHash = hash(randomUUID());
    await this.dummyHash;
  }

  /** The signing secret, or 404: without it the platform surface does not exist. */
  secret(): string {
    const secret = this.config.get<string>('PLATFORM_JWT_SECRET') ?? '';
    if (!secret) throw new NotFoundException();
    if (
      secret.length < 32 ||
      secret === this.config.get<string>('JWT_ACCESS_SECRET')
    ) {
      this.logger.error(
        'PLATFORM_JWT_SECRET en az 32 karakter olmalı ve JWT_ACCESS_SECRET ile aynı olmamalı',
      );
      throw new NotFoundException();
    }
    return secret;
  }

  async login(email: string, password: string, code: string) {
    const secret = this.secret();
    await this.limiter.hit(
      `platform-login:${ipBucket(RequestContext.get().ipAddress)}`,
      IP_LIMIT,
    );
    const started = Date.now();
    try {
      return await this.signIn(secret, email, password, code);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        await setTimeout(Math.max(0, FAILURE_MS - (Date.now() - started)));
      }
      throw error;
    }
  }

  private signIn(
    secret: string,
    email: string,
    password: string,
    code: string,
  ) {
    return TenantContext.runAsSystem(async () => {
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { email: email.trim().toLowerCase() },
      });
      if (!admin || !admin.isActive) {
        await this.burnPasswordCheck(password);
        await this.audit('login_failed', admin?.id ?? null);
        throw failed();
      }

      // The attempt is counted BEFORE it is checked, so parallel guesses cannot
      // all pass the lock test.
      const now = new Date();
      await this.prisma.platformAdmin.updateMany({
        where: { id: admin.id, lockedUntil: { lt: now } },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
      const attempt = await this.prisma.platformAdmin.update({
        where: { id: admin.id },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true, lockedUntil: true },
      });
      const locked =
        attempt.lockedUntil !== null || attempt.failedLoginCount > MAX_FAILURES;

      const passwordOk = await verify(admin.passwordHash, password);
      const step = this.totpStep(admin, code);
      // Replay guard: only one request can claim a time step.
      const claimed =
        !locked && passwordOk && step !== null
          ? await this.prisma.platformAdmin.updateMany({
              where: {
                id: admin.id,
                isActive: true,
                OR: [
                  { totpLastUsedStep: null },
                  { totpLastUsedStep: { lt: step } },
                ],
              },
              data: {
                totpLastUsedStep: step,
                failedLoginCount: 0,
                lockedUntil: null,
              },
            })
          : { count: 0 };
      if (claimed.count !== 1) {
        // Also repairs a count left without a lock (crash between the two writes).
        if (
          attempt.lockedUntil === null &&
          attempt.failedLoginCount >= MAX_FAILURES
        ) {
          this.logger.warn(`Platform yöneticisi kilitlendi: ${admin.id}`);
          await this.prisma.platformAdmin.update({
            where: { id: admin.id },
            data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
          });
          await this.audit('locked', admin.id);
        }
        await this.audit('login_failed', admin.id);
        throw failed();
      }

      // Written before the token exists: no unrecorded session.
      await this.audit('login', admin.id);
      const accessToken = await this.jwt.signAsync(
        { sub: admin.id, ver: admin.authVersion },
        {
          secret,
          audience: AUDIENCE,
          expiresIn: SESSION_SECONDS,
          algorithm: 'HS256',
        },
      );
      return { accessToken, expiresIn: SESSION_SECONDS };
    });
  }

  /** The admin behind a platform token; re-read on every request. */
  async session(token: string): Promise<PlatformAdminIdentity> {
    const secret = this.secret();
    let payload: { sub?: unknown; ver?: unknown };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
    } catch {
      throw noSession();
    }
    const { sub, ver } = payload;
    if (typeof sub !== 'string' || typeof ver !== 'number') throw noSession();
    const admin = await TenantContext.runAsSystem(() =>
      this.prisma.platformAdmin.findUnique({
        where: { id: sub },
        select: { id: true, email: true, isActive: true, authVersion: true },
      }),
    );
    if (!admin?.isActive || admin.authVersion !== ver) throw noSession();
    return { id: admin.id, email: admin.email };
  }

  /**
   * A fresh TOTP code for a sensitive action. Same counting, lock and replay
   * guard as sign-in.
   */
  async confirmCode(adminId: string, code: string): Promise<void> {
    await TenantContext.runAsSystem(async () => {
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { id: adminId },
      });
      const now = new Date();
      if (!admin?.isActive || (admin.lockedUntil ?? now) > now) {
        await this.audit('code_refused', admin?.id ?? null);
        throw badCode();
      }
      await this.prisma.platformAdmin.updateMany({
        where: { id: adminId, lockedUntil: { lt: now } },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
      const attempt = await this.prisma.platformAdmin.update({
        where: { id: adminId },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true },
      });
      const step = this.totpStep(admin, code);
      const claimed =
        step !== null && attempt.failedLoginCount <= MAX_FAILURES
          ? await this.prisma.platformAdmin.updateMany({
              where: {
                id: adminId,
                isActive: true,
                OR: [
                  { totpLastUsedStep: null },
                  { totpLastUsedStep: { lt: step } },
                ],
              },
              data: {
                totpLastUsedStep: step,
                failedLoginCount: 0,
                lockedUntil: null,
              },
            })
          : { count: 0 };
      if (claimed.count === 1) return;
      if (attempt.failedLoginCount >= MAX_FAILURES) {
        await this.prisma.platformAdmin.update({
          where: { id: adminId },
          data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
        });
        await this.audit('locked', adminId);
      }
      await this.audit('code_refused', adminId);
      throw badCode();
    });
  }

  /**
   * For the other platform services. Never pass passwords, codes or tokens.
   * With `db` the row commits or rolls back together with the change.
   */
  async record(
    action: string,
    adminId: string,
    detail?: Record<string, string | string[]>,
    db?: PrismaTx,
  ): Promise<void> {
    await TenantContext.runAsSystem(() =>
      this.audit(action, adminId, detail, db),
    );
  }

  /** Ends every open session of the admin. */
  async logout(adminId: string): Promise<void> {
    await TenantContext.runAsSystem(async () => {
      await this.prisma.platformAdmin.update({
        where: { id: adminId },
        data: { authVersion: { increment: 1 } },
      });
      await this.audit('logout', adminId);
    });
  }

  // The methods below are for the server-side CLI; no HTTP route calls them.

  async create(email: string, password: string) {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw new Error('Geçersiz e-posta');
    }
    if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
      throw new Error(`Parola ${MIN_PASSWORD}-${MAX_PASSWORD} karakter olmalı`);
    }
    const secret = generateTotpSecret();
    const passwordHash = await hash(password);
    await TenantContext.runAsSystem(async () => {
      const { id } = await this.prisma.platformAdmin.create({
        data: {
          id: randomUUID(),
          email: address,
          passwordHash,
          totpSecretEncrypted: encryptTotpSecret(secret, this.totpKey()),
        },
        select: { id: true },
      });
      await this.audit('admin_created', id);
    });
    return { email: address, secret };
  }

  async disable(email: string): Promise<void> {
    await this.change(email, 'admin_disabled', { isActive: false });
  }

  async resetTotp(email: string) {
    const secret = generateTotpSecret();
    await this.change(email, 'admin_totp_reset', {
      totpSecretEncrypted: encryptTotpSecret(secret, this.totpKey()),
      totpLastUsedStep: null,
      failedLoginCount: 0,
      lockedUntil: null,
    });
    return { secret };
  }

  private async change(
    email: string,
    action: string,
    data: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    await TenantContext.runAsSystem(async () => {
      const admin = await this.prisma.platformAdmin.findUnique({
        where: { email: email.trim().toLowerCase() },
        select: { id: true },
      });
      if (!admin) throw new Error('Yönetici bulunamadı');
      await this.prisma.platformAdmin.update({
        where: { id: admin.id },
        data: { ...data, authVersion: { increment: 1 } },
      });
      await this.audit(action, admin.id);
    });
  }

  /** Null when the code is wrong or the stored secret cannot be read. */
  private totpStep(
    admin: {
      id: string;
      totpSecretEncrypted: string;
      totpLastUsedStep: bigint | null;
    },
    code: string,
  ): bigint | null {
    try {
      return verifyTotpCode(
        decryptTotpSecret(admin.totpSecretEncrypted, this.totpKey()),
        code,
        { lastUsedStep: admin.totpLastUsedStep },
      );
    } catch {
      this.logger.error(
        `TOTP sırrı çözülemedi (TOTP_ENCRYPTION_KEY?): ${admin.id}`,
      );
      return null;
    }
  }

  private totpKey(): string {
    const dedicated = this.config.get<string>('TOTP_ENCRYPTION_KEY') ?? '';
    const production = this.config.get<string>('NODE_ENV') === 'production';
    const key = dedicated || (production ? '' : this.secret());
    if (key.length < 32) {
      throw new Error('TOTP_ENCRYPTION_KEY en az 32 karakter olmalı');
    }
    return key;
  }

  /** Unknown accounts cost the same time as known ones. */
  private async burnPasswordCheck(password: string): Promise<void> {
    this.dummyHash ??= hash(randomUUID());
    await verify(await this.dummyHash, password);
  }

  /** Call inside runAsSystem. Never receives passwords, codes or tokens. */
  private async audit(
    action: string,
    adminId: string | null,
    detail?: Record<string, string | string[]>,
    db: PrismaTx = this.prisma,
  ): Promise<void> {
    const request = RequestContext.get();
    await db.platformAuditLog.create({
      data: {
        id: randomUUID(),
        adminId,
        action,
        ...(detail ? { detail } : {}),
        ipAddress: request.ipAddress?.slice(0, 45) ?? null,
        userAgent: request.userAgent?.slice(0, 512) ?? null,
      },
    });
  }
}
