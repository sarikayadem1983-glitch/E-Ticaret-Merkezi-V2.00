import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { AiQuotaService, currentYearMonth } from './ai-quota.service.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';

function makeQuotaService(limitRaw = '2') {
  const aiUsageLedger = {
    findUnique: vi.fn(),
    createMany: vi.fn().mockResolvedValue({ count: 1 }),
    updateMany: vi.fn(),
  };
  const prisma = {
    aiUsageLedger,
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ aiUsageLedger }),
    ),
  };
  const config = {
    get: vi.fn((key: string) =>
      key === 'AI_MONTHLY_REQUEST_LIMIT' ? limitRaw : undefined,
    ),
  } as unknown as ConfigService;

  return {
    aiUsageLedger,
    service: new AiQuotaService(prisma as unknown as TenantPrismaClient, config),
  };
}

describe('AiQuotaService (AIE-01)', () => {
  it('formats currentYearMonth in UTC YYYY-MM', () => {
    expect(currentYearMonth(new Date('2026-01-15T12:00:00Z'))).toBe('2026-01');
    expect(currentYearMonth(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });

  it('reserveSlot performs insert-if-missing + conditional updateMany under requestsCount < limit', async () => {
    const { aiUsageLedger, service } = makeQuotaService('2');
    aiUsageLedger.updateMany.mockResolvedValueOnce({ count: 1 });
    aiUsageLedger.updateMany.mockResolvedValueOnce({ count: 0 });

    const first = await TenantContext.run(TENANT_A, () => service.reserveSlot());
    expect(first.reserved).toBe(true);
    expect(aiUsageLedger.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT_A,
          requestsCount: { lt: 2 },
        }),
        data: {
          requestsCount: { increment: 1 },
        },
      }),
    );

    const second = await TenantContext.run(TENANT_A, () => service.reserveSlot());
    expect(second.reserved).toBe(false);
  });

  it('reserveSlotOrThrow throws 403 AI_QUOTA_EXCEEDED when atomic claim returns 0', async () => {
    const { aiUsageLedger, service } = makeQuotaService('2');
    aiUsageLedger.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      TenantContext.run(TENANT_A, () => service.reserveSlotOrThrow()),
    ).rejects.toThrow(ForbiddenException);
  });

  it('releaseSlot decrements requestsCount safely without going below zero', async () => {
    const { aiUsageLedger, service } = makeQuotaService('2');
    aiUsageLedger.updateMany.mockResolvedValue({ count: 1 });

    await TenantContext.run(TENANT_A, () => service.releaseSlot('2026-11'));
    expect(aiUsageLedger.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: TENANT_A,
          period: '2026-11',
          requestsCount: { gt: 0 },
        }),
        data: { requestsCount: { decrement: 1 } },
      }),
    );
  });

  it('recordUsage clamps NaN/Infinity/negative inputs to safe integers', async () => {
    const { aiUsageLedger, service } = makeQuotaService('10');
    aiUsageLedger.updateMany.mockResolvedValue({ count: 1 });

    await TenantContext.run(TENANT_A, () =>
      service.recordUsage('2026-12', {
        promptTokens: Number.NaN,
        completionTokens: Infinity,
        estimatedCostKurus: -5,
      }),
    );
    expect(aiUsageLedger.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          totalTokens: { increment: 0 },
          totalCostKurus: { increment: 0 },
        },
      }),
    );
  });

  it('getUsage computes remainingRequests cleanly', async () => {
    const { aiUsageLedger, service } = makeQuotaService('10');
    aiUsageLedger.findUnique.mockResolvedValue({
      requestsCount: 3,
      totalTokens: 500,
      totalCostKurus: 4,
    });

    const usage = await TenantContext.run(TENANT_A, () =>
      service.getUsage('2026-12'),
    );
    expect(usage).toEqual({
      period: '2026-12',
      limit: 10,
      requestsCount: 3,
      totalTokens: 500,
      totalCostKurus: 4,
      remainingRequests: 7,
    });
  });
});
