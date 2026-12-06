import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { DUMMY_HASH } from './auth.service.js';

/** OPS-05: shown wherever an erased account's name used to appear. */
export const ERASED_NAME = 'Silinmiş kullanıcı';

/** OPS-05: unique, undeliverable (.invalid is reserved, RFC 2606) and free of personal data. */
export const erasedEmail = (userId: string) =>
  `silinmis-${userId}@erased.invalid`;

export interface Account {
  id: string;
  name: string;
  /** False when deactivated or soft-deleted. */
  usable: boolean;
  passwordHash: string;
}

/**
 * Public API of the auth module for global accounts (users table). Users are
 * global, so every query here runs in system context and filters by the
 * e-mail or id it is given. Callers never see password hashes they did not ask
 * to verify.
 */
@Injectable()
export class AccountsService {
  constructor(@InjectPrisma() private readonly prisma: TenantPrismaClient) {}

  /** The account with this (normalised) e-mail, or null. */
  async findByEmail(email: string): Promise<Account | null> {
    const user = await TenantContext.runAsSystem(() =>
      this.prisma.user.findUnique({
        where: { email },
        select: {
          id: true,
          name: true,
          passwordHash: true,
          isActive: true,
          deletedAt: true,
        },
      }),
    );
    return (
      user && {
        id: user.id,
        name: user.name,
        passwordHash: user.passwordHash,
        usable: user.isActive && user.deletedAt === null,
      }
    );
  }

  /** The account with this id, or null. System context, filtered by id. */
  async findById(userId: string): Promise<Account | null> {
    const user = await TenantContext.runAsSystem(() =>
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          passwordHash: true,
          isActive: true,
          deletedAt: true,
        },
      }),
    );
    return (
      user && {
        id: user.id,
        name: user.name,
        passwordHash: user.passwordHash,
        usable: user.isActive && user.deletedAt === null,
      }
    );
  }

  /**
   * OPS-05: the user's own profile for a personal data export. Never the
   * password hash. System context, filtered by id.
   */
  exportProfile(userId: string) {
    return TenantContext.runAsSystem(() =>
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    );
  }

  /**
   * OPS-05, inside the caller's transaction: erases the account's personal
   * data. The row stays (memberships, audit logs and orders refer to its id),
   * but name and e-mail are replaced, the password can never match again, the
   * account is switched off and every unused e-mail token is spent. Returns
   * false when the account was already erased.
   */
  /**
   * Hash of a fresh random secret nobody knows: no password verifies against
   * it. Computed before the erasure transaction so no lock waits on argon2.
   */
  unusableHash(): Promise<string> {
    return hash(randomBytes(32).toString('base64url'));
  }

  async anonymize(
    tx: PrismaTx,
    userId: string,
    unusableHash: string,
  ): Promise<boolean> {
    return TenantContext.runAsSystem(async () => {
      const current = await tx.user.findUnique({
        where: { id: userId },
        select: { email: true, deletedAt: true },
      });
      if (!current || current.deletedAt) return false;
      const erased = erasedEmail(userId);
      // Exception to module boundaries, on purpose: the invitations module
      // depends on auth, so auth cannot call it. Global account erasure must
      // also clear the address from every store's invitations in the same
      // transaction; pending ones are revoked.
      await tx.invitation.updateMany({
        where: { email: current.email, status: 'pending' },
        data: { status: 'revoked', revokedAt: new Date() },
      });
      await tx.invitation.updateMany({
        where: {
          OR: [{ acceptedByUserId: userId }, { email: current.email }],
        },
        data: { email: erased },
      });
      const { count } = await tx.user.updateMany({
        where: { id: userId, deletedAt: null },
        data: {
          name: ERASED_NAME,
          email: erased,
          passwordHash: unusableHash,
          isActive: false,
          emailVerifiedAt: null,
          lastTenantId: null,
          deletedAt: new Date(),
        },
      });
      await tx.userToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      return count === 1;
    });
  }

  /**
   * True only for a usable account with the right password. An unknown
   * account is verified against a dummy hash, so timing reveals nothing.
   */
  async verifyPassword(
    account: Account | null,
    password: string,
  ): Promise<boolean> {
    const ok = await verify(account?.passwordHash ?? DUMMY_HASH, password);
    return ok && !!account?.usable;
  }

  /**
   * Tenant context, inside the caller's transaction: revokes every unrevoked
   * refresh token of the user in the current tenant only (the extension
   * filters by tenant). Returns the revoked count.
   */
  async revokeRefreshTokensInTenant(
    tx: PrismaTx,
    userId: string,
  ): Promise<number> {
    const { count } = await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  hashPassword(password: string): Promise<string> {
    return hash(password);
  }

  /**
   * Inside the caller's transaction: a new account whose e-mail is already
   * verified (it was proven by an invitation token).
   */
  create(
    tx: PrismaTx,
    data: {
      name: string;
      email: string;
      passwordHash: string;
      lastTenantId: string;
    },
  ): Promise<{ id: string }> {
    return TenantContext.runAsSystem(() =>
      tx.user.create({
        data: { ...data, emailVerifiedAt: new Date() },
        select: { id: true },
      }),
    );
  }

  /** Inside the caller's transaction. Keeps an earlier verification time. */
  async markEmailVerified(tx: PrismaTx, userId: string): Promise<void> {
    await TenantContext.runAsSystem(() =>
      tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      }),
    );
  }
}
