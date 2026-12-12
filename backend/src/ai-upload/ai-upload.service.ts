import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import { sanitizeAiText } from '../ai-engine/ai-guard.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  ApplyImageAttributesDto,
  ApplySuggestionDto,
  BulkEnrichDto,
  ExtractImageAttributesDto,
  GenerateSuggestionDto,
  ListSuggestionsQuery,
} from './ai-upload.dto.js';

const MODULE = 'ai-upload';
const MAX_DESCRIPTION_LENGTH = 4000;

@Injectable()
export class AiUploadService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly aiEngine: AiEngineService,
  ) {}

  async generate(
    user: AuthUser,
    companyId: string,
    dto: GenerateSuggestionDto,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const tenantId = TenantContext.requireTenantId();
    const product = await this.prisma.product.findFirst({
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

    // AiEngineService atomically reserves quota BEFORE calling provider and records usage.
    const generated = await this.aiEngine.generateMarketplaceSuggestion({
      tenantId,
      channel: dto.channel,
      productName: product.name,
      currentDescription: product.description,
      brandName: product.brand?.name,
      categoryName: product.category?.name,
      hints: dto.hints,
    });

    return this.prisma.$transaction(async (tx) => {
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
    const suggestions: Array<
      ReturnType<AiUploadService['serializeSuggestion']>
    > = [];
    const skippedProductIds: string[] = [];
    let stoppedByQuota = false;

    for (const product of products) {
      if (stoppedByQuota) {
        skippedProductIds.push(product.id);
        continue;
      }

      const generated = await this.aiEngine.tryGenerateMarketplaceSuggestion({
        tenantId,
        channel: dto.channel,
        productName: product.name,
        currentDescription: product.description,
        brandName: product.brand?.name,
        categoryName: product.category?.name,
        hints: dto.hints,
      });

      if (!generated) {
        stoppedByQuota = true;
        skippedProductIds.push(product.id);
        continue;
      }

      const created = await this.prisma.aiProductSuggestion.create({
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

      suggestions.push(this.serializeSuggestion(created));
    }

    const finalUsage = await this.aiEngine.getUsage();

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
        remainingQuota: finalUsage.remainingRequests,
        suggestions,
        skippedProductIds,
      },
    };
  }

  /**
   * AIU-02: Extracts color, material and category suggestions from a product image.
   * Never mutates Product; delegates AI analysis & quota tracking to `AiEngineService`.
   */
  async extractImageAttributes(
    user: AuthUser,
    companyId: string,
    dto: ExtractImageAttributesDto,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const tenantId = TenantContext.requireTenantId();

    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, companyId, deletedAt: null },
      include: {
        brand: { select: { name: true } },
      },
    });
    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Ürün bulunamadı',
      });
    }

    const image = await this.prisma.productImage.findFirst({
      where: {
        productId: product.id,
        companyId,
        deletedAt: null,
        ...(dto.imageId ? { id: dto.imageId } : {}),
      },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        storageKey: true,
        contentType: true,
        width: true,
        height: true,
        byteSize: true,
      },
    });
    if (!image) {
      throw new NotFoundException({
        code: 'IMAGE_NOT_FOUND',
        message: 'Ürün görseli bulunamadı',
      });
    }

    const availableCategories = await this.prisma.category.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 100,
    });

    const extracted = await this.aiEngine.extractImageAttributes({
      tenantId,
      storageKey: image.storageKey,
      contentType: image.contentType,
      width: image.width,
      height: image.height,
      byteSize: image.byteSize,
      productName: product.name,
      currentDescription: product.description,
      brandName: product.brand?.name,
      hints: dto.hints,
      availableCategories,
    });

    await this.audit.record({
      action: 'CREATE',
      module: MODULE,
      entityType: 'AiImageAttributeExtraction',
      entityId: image.id,
      actorUserId: user.sub,
      after: {
        productId: product.id,
        imageId: image.id,
        overallConfidence: extracted.overallConfidence,
        lowConfidence: extracted.lowConfidence,
        reviewRequired: extracted.reviewRequired,
        model: extracted.usage.model,
        estimatedCostKurus: extracted.usage.estimatedCostKurus,
        injectionDetected: extracted.injectionDetected,
      },
    });

    return {
      data: {
        productId: product.id,
        imageId: image.id,
        ...extracted,
      },
    };
  }

  /**
   * AIU-02: Applies user-confirmed image attributes (category/color/material) to the product.
   * Checks company permission first, then requires explicit `confirm: true`.
   */
  async applyImageAttributes(
    user: AuthUser,
    companyId: string,
    dto: ApplyImageAttributesDto,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    if (dto.confirm !== true) {
      throw new UnprocessableEntityException({
        code: 'CONFIRMATION_REQUIRED',
        message:
          'AI görsel özellik önerisini ürüne uygulamak için açık onay (confirm: true) gerekir',
      });
    }

    const cleanColor = dto.color ? sanitizeAiText(dto.color).cleaned : '';
    const cleanMaterial = dto.material
      ? sanitizeAiText(dto.material).cleaned
      : '';
    const shouldAppend = dto.appendToDescription !== false;

    if (!dto.categoryId && !(shouldAppend && (cleanColor || cleanMaterial))) {
      throw new UnprocessableEntityException({
        code: 'NO_CHANGES_SPECIFIED',
        message: 'Uygulanacak en az bir kategori, renk veya materyal belirtilmelidir',
      });
    }

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: dto.productId, companyId, deletedAt: null },
        select: { id: true, categoryId: true, description: true },
      });
      if (!product) {
        throw new NotFoundException({
          code: 'PRODUCT_NOT_FOUND',
          message: 'Ürün bulunamadı',
        });
      }

      if (dto.categoryId) {
        const category = await tx.category.findFirst({
          where: { id: dto.categoryId, deletedAt: null },
          select: { id: true },
        });
        if (!category) {
          throw new NotFoundException({
            code: 'CATEGORY_NOT_FOUND',
            message: 'Kategori bulunamadı',
          });
        }
      }

      const appliedFields: string[] = [];
      const updateData: { categoryId?: string; description?: string } = {};

      if (dto.categoryId) {
        updateData.categoryId = dto.categoryId;
        appliedFields.push('categoryId');
      }

      if (shouldAppend && (cleanColor || cleanMaterial)) {
        const parts: string[] = [];
        if (cleanColor) {
          parts.push(`Renk: ${cleanColor}`);
          appliedFields.push('color');
        }
        if (cleanMaterial) {
          parts.push(`Materyal: ${cleanMaterial}`);
          appliedFields.push('material');
        }
        const suffix = `Özellikler: ${parts.join(', ')}`;
        const base = (product.description ?? '').trim();
        updateData.description = (base ? `${base}\n\n${suffix}` : suffix).slice(
          0,
          MAX_DESCRIPTION_LENGTH,
        );
      }

      const updated = await tx.product.update({
        where: { id: product.id },
        data: updateData,
        select: { id: true, categoryId: true, description: true },
      });

      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'Product',
          entityId: product.id,
          actorUserId: user.sub,
          before: {
            categoryId: product.categoryId,
            description: product.description,
          },
          after: {
            categoryId: updated.categoryId,
            description: updated.description,
            appliedFields,
            appliedAt: now.toISOString(),
          },
        },
        tx,
      );

      return {
        data: {
          productId: updated.id,
          categoryId: updated.categoryId,
          description: updated.description,
          appliedFields,
          appliedAt: now.toISOString(),
        },
      };
    });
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
    const usage = await this.aiEngine.getUsage(period);
    return {
      data: {
        period: usage.period,
        limit: usage.limit,
        requestsCount: usage.requestsCount,
        totalTokens: usage.totalTokens,
        totalCostKurus: usage.totalCostKurus,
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
