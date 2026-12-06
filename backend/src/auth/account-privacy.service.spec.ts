import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TenantContext } from '../tenancy/tenant-context.js';
import { AccountPrivacyService } from './account-privacy.service.js';

const USER = '11111111-1111-4111-8111-111111111111';
const T1 = '22222222-2222-4222-8222-222222222222';
const T2 = '33333333-3333-4333-8333-333333333333';

function setup(
  opts: { passwordOk?: boolean; owned?: string[]; erased?: boolean } = {},
) {
  const calls: string[] = [];
  const accounts = {
    findById: vi.fn().mockResolvedValue({ id: USER, usable: true }),
    verifyPassword: vi.fn().mockResolvedValue(opts.passwordOk ?? true),
    exportProfile: vi
      .fn()
      .mockResolvedValue({ id: USER, name: 'Ayşe', email: 'a@test.local' }),
    unusableHash: vi.fn(async () => {
      calls.push('hash');
      return '$argon2id$unusable';
    }),
    anonymize: vi.fn(async () => {
      calls.push('anonymize');
      return !opts.erased;
    }),
  };
  const memberships = {
    exportForUser: vi.fn().mockResolvedValue([{ tenantName: 'M' }]),
    lockAllForUserAndFindOwned: vi.fn(async () => {
      calls.push(TenantContext.isSystem() ? 'lock' : 'lock-NOT-SYSTEM');
      return opts.owned ?? [];
    }),
    deactivateAllForUser: vi.fn(async () => {
      calls.push('deactivate');
      return [T1];
    }),
    bumpAuthVersionForUser: vi.fn(async () => {
      calls.push('bump');
      return [T1, T2];
    }),
  };
  const repository = {
    prisma: {
      $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn({})),
    },
    lockUser: vi.fn(async () => {
      calls.push('lockUser');
    }),
    revokeAllForUserEverywhere: vi.fn(async () => {
      calls.push('revoke');
      return [{ tenantId: T2, count: 1 }];
    }),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const limits = { beforeErasure: vi.fn().mockResolvedValue(undefined) };
  const service = new AccountPrivacyService(
    accounts as never,
    memberships as never,
    repository as never,
    audit as never,
    limits as never,
  );
  return { service, accounts, memberships, repository, audit, limits, calls };
}

describe('AccountPrivacyService (OPS-05)', () => {
  describe('exportOwnData', () => {
    it('returns only the caller profile, memberships and retention periods', async () => {
      const ctx = setup();
      const data = await ctx.service.exportOwnData(USER);
      expect(ctx.accounts.exportProfile).toHaveBeenCalledWith(USER);
      expect(ctx.memberships.exportForUser).toHaveBeenCalledWith(USER);
      expect(data.profile).toEqual({
        id: USER,
        name: 'Ayşe',
        email: 'a@test.local',
      });
      expect(data.retentionPeriods.length).toBeGreaterThan(0);
      expect(JSON.stringify(data.profile)).not.toMatch(/passwordHash|token/i);
    });

    it('audits the export as PII_READ without personal data', async () => {
      const ctx = setup();
      await ctx.service.exportOwnData(USER);
      expect(ctx.audit.record).toHaveBeenCalledWith({
        action: 'PII_READ',
        module: 'auth',
        entityType: 'PersonalDataExport',
        entityId: USER,
      });
    });
  });

  describe('eraseOwnAccount', () => {
    it('rate limits before checking the password', async () => {
      const ctx = setup();
      ctx.limits.beforeErasure.mockRejectedValueOnce(new Error('429'));
      await expect(ctx.service.eraseOwnAccount(USER, 'x')).rejects.toThrow(
        '429',
      );
      expect(ctx.accounts.verifyPassword).not.toHaveBeenCalled();
    });

    it('refuses a wrong password and changes nothing', async () => {
      const ctx = setup({ passwordOk: false });
      await expect(
        ctx.service.eraseOwnAccount(USER, 'yanlis'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(ctx.repository.prisma.$transaction).not.toHaveBeenCalled();
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });

    it('refuses an active store owner and changes nothing', async () => {
      const ctx = setup({ owned: [T1] });
      await expect(
        ctx.service.eraseOwnAccount(USER, 'dogru'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.calls).toEqual(['hash', 'lockUser', 'lock']);
      expect(ctx.accounts.anonymize).not.toHaveBeenCalled();
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });

    it('locks, deactivates, ends sessions and anonymizes in one system transaction', async () => {
      const ctx = setup();
      await ctx.service.eraseOwnAccount(USER, 'dogru');
      expect(ctx.repository.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(ctx.calls).toEqual([
        'hash',
        'lockUser',
        'lock',
        'deactivate',
        'bump',
        'revoke',
        'anonymize',
        'deactivate',
      ]);
      expect(ctx.accounts.anonymize).toHaveBeenCalledWith(
        {},
        USER,
        '$argon2id$unusable',
      );
    });

    it('writes no audit rows when the account was already erased (double submit)', async () => {
      const ctx = setup({ erased: true });
      await ctx.service.eraseOwnAccount(USER, 'dogru');
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });

    it('writes one PII_ERASED row per affected store, without personal data', async () => {
      const ctx = setup();
      const tenants: (string | undefined)[] = [];
      ctx.audit.record.mockImplementation(async () => {
        tenants.push(TenantContext.tenantId());
      });
      await ctx.service.eraseOwnAccount(USER, 'dogru');
      expect([...tenants].sort()).toEqual([T1, T2].sort());
      for (const [event] of ctx.audit.record.mock.calls) {
        expect(event).toEqual({
          action: 'PII_ERASED',
          module: 'auth',
          entityType: 'User',
          entityId: USER,
          after: { erased: true },
          actorUserId: USER,
        });
      }
    });

    it('keeps the erasure when an audit write fails', async () => {
      const ctx = setup();
      ctx.audit.record.mockRejectedValue(new Error('db'));
      await expect(
        ctx.service.eraseOwnAccount(USER, 'dogru'),
      ).resolves.toBeUndefined();
      expect(ctx.accounts.anonymize).toHaveBeenCalledTimes(1);
    });
  });
});
