import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { parseMonthlyRequestLimit } from './ai-engine.config.js';
import type { AiQuotaSnapshot } from './ai-engine.types.js';

const MAX_TOKENS_PER_REQUEST = 2_000_000;
const MAX_KURUS_PER_REQUEST = 10_000_000;

export interface QuotaConsumptionInput {
  promptTokens: number;
  completionTokens: number;
  estimatedCostKurus: number;
}

export function currentYearMonth(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function safeNonNegativeInt(raw: number, max: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(Math.trunc(raw), max);
}

/**
 * AIE-01 centralized tenant quota & cost tracking on top of existing `ai_usage_ledger`.
 * Only accesses `aiUsageLedger` — never touches any other module's tables.
 * Uses atomic pre-call slot reservation to prevent concurrent upstream credit burn (TOCTOU).
 */
@Injectable()
export class AiQuotaService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly config: ConfigService,
  ) {}

  getMonthlyLimit(): number {
    return parseMonthlyRequestLimit(
      this.config.get<string>('AI_MONTHLY_REQUEST_LIMIT'),
    );
  }

  async getUsage(period?: string): Promise<AiQuotaSnapshot> {
    const tenantId = TenantContext.requireTenantId();
    const targetPeriod = period ?? currentYearMonth();
    const limit = this.getMonthlyLimit();

    const row = await this.prisma.aiUsageLedger.findUnique({
      where: { tenantId_period: { tenantId, period: targetPeriod } },
    });

    const requestsCount = row?.requestsCount ?? 0;
    return {
      period: targetPeriod,
      limit,
      requestsCount,
      totalTokens: row?.totalTokens ?? 0,
      totalCostKurus: row?.totalCostKurus ?? 0,
      remainingRequests: Math.max(0, limit - requestsCount),
    };
  }

  /**
   * Atomically reserves 1 request slot (`requestsCount < limit`) BEFORE calling
   * an external LLM provider so concurrent requests cannot burn upstream credits.
   * Returns `false` when the monthly quota is already exhausted.
   */
  async reserveSlot(tx?: PrismaTx): Promise<boolean> {
    const tenantId = TenantContext.requireTenantId();
    const period = currentYearMonth();
    const limit = this.getMonthlyLimit();

    const run = async (db: PrismaTx): Promise<boolean> => {
      await db.aiUsageLedger.upsert({
        where: { tenantId_period: { tenantId, period } },
        create: {
          tenantId,
          period,
          requestsCount: 0,
          totalTokens: 0,
          totalCostKurus: 0,
        },
        update: {},
      });

      const claimed = await db.aiUsageLedger.updateMany({
        where: {
          tenantId,
          period,
          requestsCount: { lt: limit },
        },
        data: {
          requestsCount: { increment: 1 },
        },
      });

      return claimed.count > 0;
    };

    if (tx) return run(tx);
    return this.prisma.$transaction((innerTx) => run(innerTx));
  }

  /**
   * Reserves 1 slot atomically or throws 403 `AI_QUOTA_EXCEEDED`.
   */
  async reserveSlotOrThrow(tx?: PrismaTx): Promise<void> {
    const ok = await this.reserveSlot(tx);
    if (!ok) {
      const limit = this.getMonthlyLimit();
      throw new ForbiddenException({
        code: 'AI_QUOTA_EXCEEDED',
        message: `Aylık AI öneri kotası (${limit}) doldu`,
      });
    }
  }

  /**
   * Compensating release when a reserved provider call fails before producing output.
   */
  async releaseSlot(tx?: PrismaTx): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    const period = currentYearMonth();
    const db = tx ?? this.prisma;
    await db.aiUsageLedger.updateMany({
      where: {
        tenantId,
        period,
        requestsCount: { gt: 0 },
      },
      data: {
        requestsCount: { decrement: 1 },
      },
    });
  }

  /**
   * Records token and kuruş cost for an already-reserved slot.
   */
  async recordUsage(usage: QuotaConsumptionInput, tx?: PrismaTx): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    const period = currentYearMonth();
    const totalTokens =
      safeNonNegativeInt(usage.promptTokens, MAX_TOKENS_PER_REQUEST) +
      safeNonNegativeInt(usage.completionTokens, MAX_TOKENS_PER_REQUEST);
    const costKurus = safeNonNegativeInt(
      usage.estimatedCostKurus,
      MAX_KURUS_PER_REQUEST,
    );

    const db = tx ?? this.prisma;
    await db.aiUsageLedger.updateMany({
      where: { tenantId, period },
      data: {
        totalTokens: { increment: totalTokens },
        totalCostKurus: { increment: costKurus },
      },
    });
  }
}
