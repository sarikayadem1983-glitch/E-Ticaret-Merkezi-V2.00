import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  generateMarketplaceSuggestion,
  sanitizeAiText,
} from './ai-prompt.engine.js';
import type {
  ApplySuggestionDto,
  BulkEnrichDto,
  GenerateSuggestionDto,
  ListSuggestionsQuery,
} from './ai-upload.dto.js';

const MODULE = 'ai-upload';
const DEFAULT_MONTHLY_LIMIT = 100;

function currentYearMonth(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

@Injectable()
export class AiUploadService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private monthlyRequestLimit(): number {
    const raw = this.config.get<string>('AI_MONTHLY_REQUEST_LIMIT');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_MONTHLY_LIMIT;
  }

  async generate(
    user: AuthUser,
    companyId: string,
    dto: GenerateSuggestionDto,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const tenantId = TenantContext.requireTenantId();
    const period = currentYearMonth();
    const limit = this.monthlyRequestLimit();

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: dto.productId, companyId, deletedAt: null },
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
        },
      });
      if (!product) {
        throw new NotFoundException({
          code: 'PRODUCT_NOT_FOUND',
          message: 'Ürün bulunamadı',
        });
      }

      const ledger = await tx.aiUsageLedger.findUnique({
        where: { tenantId_period: { tenantId, period } },
      });
      if (ledger && ledger.requestsCount >= limit) {
        throw new ForbiddenException({
          code: 'AI_QUOTA_EXCEEDED',
          message: `Aylık AI öneri kotası (${limit}) doldu`,
        });
      }

      const generated = generateMarketplaceSuggestion({
        channel: dto.channel,
        productName: product.name,
        currentDescription: product.description,
        brandName: product.brand?.name,
        categoryName: product.category?.name,
        hints: dto.hints,
      });

      // Suggestion is ALWAYS saved as 'pending' — Product is never modified without approval.
      const suggestion = await tx.aiProductSuggestion.create({
        data: {
          tenantId,
          companyId,
          productId: product.id,
          channel: dto.channel,
          status: 'pending',
          suggestedTitle: generated.title,
          suggestedDescription: generated.description,
          suggestedKeywords: generated.keywords,
          model: generated.model,
          promptTokens: generated.promptTokens,
          completionTokens: generated.completionTokens,
          estimatedCostKurus: generated.estimatedCostKurus,
          createdBy: user.sub,
        },
      });

      const totalTokens = generated.promptTokens + generated.completionTokens;
      await tx.aiUsageLedger.upsert({
        where: { tenantId_period: { tenantId, period } },
        create: {
          tenantId,
          period,
          requestsCount: 1,
          totalTokens,
          totalCostKurus: generated.estimatedCostKurus,
        },
        update: {
          requestsCount: { increment: 1 },
          totalTokens: { increment: totalTokens },
          totalCostKurus: { increment: generated.estimatedCostKurus },
        },
      });

      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: 'AiProductSuggestion',
          entityId: suggestion.id,
          actorUserId: user.sub,
          after: {
            productId: product.id,
            channel: dto.channel,
            model: generated.model,
            estimatedCostKurus: generated.estimatedCostKurus,
            injectionDetected: generated.injectionDetected,
          },
        },
        tx,
      );

      return {
        data: {
          ...this.serializeSuggestion(suggestion),
          injectionDetected: generated.injectionDetected,
        },
      };
    });
  }

  /**
   * AIU-03: bulk AI enrichment for company products.
   * Stops cleanly when the monthly tenant quota is reached and reports partial results.
   */
  async bulkEnrich(user: AuthUser, companyId: string, dto: BulkEnrichDto) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException({
        code: 'COMPANY_NOT_FOUND',
        message: 'Firma bulunamadı',
      });
    }

    const products = await this.prisma.product.findMany({
      where: {
        companyId,
        deletedAt: null,
        ...(dto.productIds ? { id: { in: dto.productIds } } : {}),
      },
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    const tenantId = TenantContext.requireTenantId();
    const period = currentYearMonth();
    const limit = this.monthlyRequestLimit();

    const suggestions: Array<ReturnType<AiUploadService['serializeSuggestion']>> = [];
    const skippedProductIds: string[] = [];
    let stoppedByQuota = false;
    let currentCount =
      (
        await this.prisma.aiUsageLedger.findUnique({
          where: { tenantId_period: { tenantId, period } },
          select: { requestsCount: true },
        })
      )?.requestsCount ?? 0;

    for (const product of products) {
      if (currentCount >= limit) {
        stoppedByQuota = true;
        skippedProductIds.push(product.id);
        continue;
      }

      const generated = generateMarketplaceSuggestion({
        channel: dto.channel,
        productName: product.name,
        currentDescription: product.description,
        brandName: product.brand?.name,
        categoryName: product.category?.name,
        hints: dto.hints,
      });

      const created = await this.prisma.$transaction(async (tx) => {
        const ledger = await tx.aiUsageLedger.findUnique({
          where: { tenantId_period: { tenantId, period } },
        });
        if (ledger && ledger.requestsCount >= limit) {
          return null;
        }

        const suggestion = await tx.aiProductSuggestion.create({
          data: {
            tenantId,
            companyId,
            productId: product.id,
            channel: dto.channel,
            status: 'pending',
            suggestedTitle: generated.title,
            suggestedDescription: generated.description,
            suggestedKeywords: generated.keywords,
            model: generated.model,
            promptTokens: generated.promptTokens,
            completionTokens: generated.completionTokens,
            estimatedCostKurus: generated.estimatedCostKurus,
            createdBy: user.sub,
          },
        });

        const totalTokens = generated.promptTokens + generated.completionTokens;
        await tx.aiUsageLedger.upsert({
          where: { tenantId_period: { tenantId, period } },
          create: {
            tenantId,
            period,
            requestsCount: 1,
            totalTokens,
            totalCostKurus: generated.estimatedCostKurus,
          },
          update: {
            requestsCount: { increment: 1 },
            totalTokens: { increment: totalTokens },
            totalCostKurus: { increment: generated.estimatedCostKurus },
          },
        });

        return suggestion;
      });

      if (!created) {
        stoppedByQuota = true;
        currentCount = limit;
        skippedProductIds.push(product.id);
        continue;
      }

      currentCount++;
      suggestions.push(this.serializeSuggestion(created));
    }

    await this.audit.record({
      action: 'CREATE',
      module: MODULE,
      entityType: 'AiBulkEnrich',
      entityId: companyId,
      actorUserId: user.sub,
      after: {
        channel: dto.channel,
        totalTargeted: products.length,
        processedCount: suggestions.length,
        skippedQuotaCount: skippedProductIds.length,
        stoppedByQuota,
      },
    });

    return {
      data: {
        channel: dto.channel,
        totalTargeted: products.length,
        processedCount: suggestions.length,
        skippedQuotaCount: skippedProductIds.length,
        stoppedByQuota,
        remainingQuota: Math.max(0, limit - currentCount),
        suggestions,
        skippedProductIds,
      },
    };
  }

  async list(
    user: AuthUser,
    companyId: string,
    query: ListSuggestionsQuery,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:read');

    const rows = await this.prisma.aiProductSuggestion.findMany({
      where: {
        companyId,
        ...(query.productId ? { productId: query.productId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return { data: rows.map((r) => this.serializeSuggestion(r)) };
  }

  async getUsage(period?: string) {
    const tenantId = TenantContext.requireTenantId();
    const targetPeriod = period ?? currentYearMonth();
    const limit = this.monthlyRequestLimit();

    const row = await this.prisma.aiUsageLedger.findUnique({
      where: { tenantId_period: { tenantId, period: targetPeriod } },
    });

    return {
      data: {
        period: targetPeriod,
        limit,
        requestsCount: row?.requestsCount ?? 0,
        totalTokens: row?.totalTokens ?? 0,
        totalCostKurus: row?.totalCostKurus ?? 0,
      },
    };
  }

  async apply(user: AuthUser, id: string, dto: ApplySuggestionDto) {
    if (dto.confirm !== true) {
      throw new UnprocessableEntityException({
        code: 'CONFIRMATION_REQUIRED',
        message: 'AI önerisini ürüne uygulamak için açık onay (confirm: true) gerekir',
      });
    }

    const existing = await this.prisma.aiProductSuggestion.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'SUGGESTION_NOT_FOUND',
        message: 'AI önerisi bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      existing.companyId,
      'products:write',
    );

    const nextTitle = dto.overrideTitle
      ? sanitizeAiText(dto.overrideTitle).cleaned
      : existing.suggestedTitle;
    const nextDescription = dto.overrideDescription
      ? sanitizeAiText(dto.overrideDescription).cleaned
      : existing.suggestedDescription;

    if (!nextTitle) {
      throw new UnprocessableEntityException({
        code: 'INVALID_TITLE',
        message: 'Uygulanacak ürün başlığı boş olamaz',
      });
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.aiProductSuggestion.updateMany({
        where: { id, status: 'pending' },
        data: {
          status: 'applied',
          approvedBy: user.sub,
          appliedAt: now,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'SUGGESTION_STATE_CONFLICT',
          message: 'Yalnızca onay bekleyen (pending) öneriler uygulanabilir',
        });
      }

      const productBefore = await tx.product.findFirst({
        where: {
          id: existing.productId,
          companyId: existing.companyId,
          deletedAt: null,
        },
        select: { id: true, name: true, description: true },
      });
      if (!productBefore) {
        throw new NotFoundException({
          code: 'PRODUCT_NOT_FOUND',
          message: 'Ürün bulunamadı',
        });
      }

      await tx.product.update({
        where: { id: productBefore.id },
        data: {
          name: nextTitle.slice(0, 250),
          description: nextDescription,
        },
      });

      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'AiProductSuggestion',
          entityId: id,
          actorUserId: user.sub,
          before: {
            status: 'pending',
            productName: productBefore.name,
          },
          after: {
            status: 'applied',
            productName: nextTitle.slice(0, 250),
            appliedAt: now.toISOString(),
          },
        },
        tx,
      );

      return tx.aiProductSuggestion.findUniqueOrThrow({ where: { id } });
    });

    return { data: this.serializeSuggestion(updated) };
  }

  async reject(user: AuthUser, id: string) {
    const existing = await this.prisma.aiProductSuggestion.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'SUGGESTION_NOT_FOUND',
        message: 'AI önerisi bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      existing.companyId,
      'products:write',
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.aiProductSuggestion.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'rejected', approvedBy: user.sub },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'SUGGESTION_STATE_CONFLICT',
          message: 'Yalnızca onay bekleyen (pending) öneriler reddedilebilir',
        });
      }

      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'AiProductSuggestion',
          entityId: id,
          actorUserId: user.sub,
          before: { status: 'pending' },
          after: { status: 'rejected' },
        },
        tx,
      );

      return tx.aiProductSuggestion.findUniqueOrThrow({ where: { id } });
    });

    return { data: this.serializeSuggestion(updated) };
  }

  private serializeSuggestion(row: {
    id: string;
    companyId: string;
    productId: string;
    channel: string;
    status: string;
    suggestedTitle: string;
    suggestedDescription: string;
    suggestedKeywords: unknown;
    model: string;
    promptTokens: number;
    completionTokens: number;
    estimatedCostKurus: number;
    approvedBy: string | null;
    appliedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      companyId: row.companyId,
      productId: row.productId,
      channel: row.channel,
      status: row.status,
      suggestedTitle: row.suggestedTitle,
      suggestedDescription: row.suggestedDescription,
      suggestedKeywords: Array.isArray(row.suggestedKeywords)
        ? row.suggestedKeywords
        : [],
      model: row.model,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      estimatedCostKurus: row.estimatedCostKurus,
      approvedBy: row.approvedBy,
      appliedAt: row.appliedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
