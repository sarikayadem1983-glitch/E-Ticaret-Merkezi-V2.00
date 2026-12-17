import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import { sanitizeAiText } from '../ai-engine/ai-guard.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { ImagesService } from '../catalog/images.service.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  ApplyImageAttributesDto,
  CleanBackgroundDto,
  ApplySuggestionDto,
  BulkEnrichDto,
  ExtractImageAttributesDto,
  GenerateSuggestionDto,
  ListSuggestionsQuery,
} from './ai-upload.dto.js';

const MODULE = 'ai-upload';
/** Same limit as the product API (catalog.dto). */
const MAX_DESCRIPTION_LENGTH = 10_000;
/** Plus one provider call (max 60 s) this stays under the BFF's 120 s. */
const BULK_DEADLINE_MS = 45_000;
/** A failed upstream call may still be billed, so a broken provider must not be hammered. */
const BULK_MAX_CONSECUTIVE_FAILURES = 3;

const ATTRIBUTE_BLOCK =
  /(?:^|\n\n)Özellikler: ((?:Renk: [^,\n]+(?:, Materyal: [^,\n]+)?)|Materyal: [^,\n]+)$/;

/**
 * Adds or replaces the trailing "Özellikler:" line. Existing text is never cut;
 * a value not given now keeps its earlier one.
 */
function withAttributes(
  description: string | null,
  color: string,
  material: string,
): string {
  const text = (description ?? '').trim();
  const block = ATTRIBUTE_BLOCK.exec(text);
  const previous = (label: string) =>
    block?.[1].match(
      new RegExp(`${label}: (.*?)(?=, (?:Renk|Materyal): |$)`),
    )?.[1] ?? '';
  const parts = [
    ['Renk', color || previous('Renk')],
    ['Materyal', material || previous('Materyal')],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`);
  const base = block ? text.slice(0, block.index).trim() : text;
  const suffix = `Özellikler: ${parts.join(', ')}`;
  const result = base ? `${base}\n\n${suffix}` : suffix;
  if (result.length > MAX_DESCRIPTION_LENGTH) {
    throw new UnprocessableEntityException({
      code: 'DESCRIPTION_TOO_LONG',
      message:
        'Özellikler eklenirse ürün açıklaması sınırı aşılır; açıklamayı kısaltın',
    });
  }
  return result;
}

const productMissing = () =>
  new NotFoundException({
    code: 'PRODUCT_NOT_FOUND',
    message: 'Ürün bulunamadı',
  });

@Injectable()
export class AiUploadService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly aiEngine: AiEngineService,
    private readonly products: ProductsService,
    private readonly images: ImagesService,
  ) {}

  private async productContext(companyId: string, productId: string) {
    const [product] = await this.products.aiContexts(companyId, {
      ids: [productId],
      take: 1,
    });
    if (!product) throw productMissing();
    return product;
  }

  async generate(
    user: AuthUser,
    companyId: string,
    dto: GenerateSuggestionDto,
  ) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const tenantId = TenantContext.requireTenantId();
    const product = await this.productContext(companyId, dto.productId);

    // AiEngineService atomically reserves quota BEFORE calling provider and records usage.
    const generated = await this.aiEngine.generateMarketplaceSuggestion({
      tenantId,
      channel: dto.channel,
      productName: product.name,
      currentDescription: product.description,
      brandName: product.brandName,
      categoryName: product.categoryName,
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

    const products = await this.products.aiContexts(companyId, {
      ids: dto.productIds,
      take: 50,
    });

    const tenantId = TenantContext.requireTenantId();
    const suggestions: Array<
      ReturnType<AiUploadService['serializeSuggestion']>
    > = [];
    const skippedProductIds: string[] = [];
    const failedProductIds: string[] = [];
    let stoppedByQuota = false;
    let stoppedByProvider = false;
    let stoppedByDeadline = false;
    let consecutiveFailures = 0;
    const deadline = Date.now() + BULK_DEADLINE_MS;

    for (const product of products) {
      stoppedByDeadline ||=
        !stoppedByQuota && !stoppedByProvider && Date.now() > deadline;
      if (stoppedByQuota || stoppedByProvider || stoppedByDeadline) {
        skippedProductIds.push(product.id);
        continue;
      }

      let generated;
      try {
        generated = await this.aiEngine.tryGenerateMarketplaceSuggestion({
          tenantId,
          channel: dto.channel,
          productName: product.name,
          currentDescription: product.description,
          brandName: product.brandName,
          categoryName: product.categoryName,
          hints: dto.hints,
        });
      } catch (error) {
        if (!(error instanceof ServiceUnavailableException)) throw error;
        failedProductIds.push(product.id);
        stoppedByProvider =
          ++consecutiveFailures >= BULK_MAX_CONSECUTIVE_FAILURES;
        continue;
      }
      consecutiveFailures = 0;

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
        skippedQuotaCount: stoppedByQuota ? skippedProductIds.length : 0,
        skippedCount: skippedProductIds.length,
        failedCount: failedProductIds.length,
        stoppedByQuota,
        stoppedByProvider,
        stoppedByDeadline,
      },
    });

    return {
      data: {
        channel: dto.channel,
        totalTargeted: products.length,
        processedCount: suggestions.length,
        skippedQuotaCount: stoppedByQuota ? skippedProductIds.length : 0,
        stoppedByQuota,
        stoppedByProvider,
        stoppedByDeadline,
        failedProductIds,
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

    const product = await this.productContext(companyId, dto.productId);
    const image = await this.images.readForAnalysis(
      user,
      product.id,
      dto.imageId,
    );
    const availableCategories = await this.products.categoryRefs(200);

    const extracted = await this.aiEngine.extractImageAttributes({
      tenantId,
      imageBytes: image.bytes,
      contentType: image.contentType,
      width: image.width,
      height: image.height,
      byteSize: image.bytes.byteLength,
      productName: product.name,
      currentDescription: product.description,
      brandName: product.brandName,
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
   * IMG-03: white-background version of a product image. Rule based, no external call.
   * Preview by default; with `apply` the result is added as a NEW image (the original stays).
   */
  async cleanBackground(user: AuthUser, companyId: string, dto: CleanBackgroundDto) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');
    const tenantId = TenantContext.requireTenantId();
    const product = await this.productContext(companyId, dto.productId);
    const image = await this.images.readForAnalysis(user, product.id, dto.imageId);

    const result = await this.aiEngine.cleanBackground({
      tenantId,
      imageBytes: image.bytes,
      contentType: image.contentType,
    });
    if (result.status === 'needs-provider') {
      return {
        data: {
          status: 'needs-provider' as const,
          reason: result.reason,
          provider: result.provider,
          applied: false,
        },
      };
    }

    let newImageId: string | undefined;
    if (dto.apply === true) {
      const created = (await this.images.upload(
        user,
        product.id,
        undefined,
        result.image,
      )) as { id?: string; data?: { id?: string } };
      newImageId = created?.id ?? created?.data?.id;
    }
    await this.audit.record({
      action: 'CREATE',
      module: MODULE,
      entityType: 'AiBackgroundClean',
      entityId: image.id,
      actorUserId: user.sub,
      after: {
        productId: product.id,
        sourceImageId: image.id,
        applied: dto.apply === true,
        newImageId: newImageId ?? null,
      },
    });
    return {
      data: {
        status: 'ready' as const,
        sourceImageId: image.id,
        contentType: result.contentType,
        width: result.width,
        height: result.height,
        applied: dto.apply === true,
        newImageId: newImageId ?? null,
        previewBase64: dto.apply === true ? undefined : result.image.toString('base64'),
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

    // Commas separate the values in the description line.
    const clean = (value?: string) =>
      value
        ? sanitizeAiText(value).cleaned.replaceAll(',', ' /').trim()
        : '';
    const cleanColor = clean(dto.color);
    const cleanMaterial = clean(dto.material);
    const shouldAppend = dto.appendToDescription !== false;

    if (!dto.categoryId && !(shouldAppend && (cleanColor || cleanMaterial))) {
      throw new UnprocessableEntityException({
        code: 'NO_CHANGES_SPECIFIED',
        message: 'Uygulanacak en az bir kategori, renk veya materyal belirtilmelidir',
      });
    }

    const now = new Date();
    await this.productContext(companyId, dto.productId);
    return this.products.applyAiContent(
      user,
      companyId,
      dto.productId,
      async (product, tx) => {
        const appliedFields: string[] = [];
        const patch: { categoryId?: string; description?: string } = {};
        if (dto.categoryId) {
          patch.categoryId = dto.categoryId;
          appliedFields.push('categoryId');
        }
        if (shouldAppend && (cleanColor || cleanMaterial)) {
          patch.description = withAttributes(
            product.description,
            cleanColor,
            cleanMaterial,
          );
          if (cleanColor) appliedFields.push('color');
          if (cleanMaterial) appliedFields.push('material');
        }
        const after = {
          categoryId: patch.categoryId ?? product.categoryId,
          description: patch.description ?? product.description,
        };
        return {
          patch,
          finish: async () => {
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
                  ...after,
                  appliedFields,
                  appliedAt: now.toISOString(),
                },
              },
              tx,
            );
            return {
              data: {
                productId: product.id,
                ...after,
                appliedFields,
                appliedAt: now.toISOString(),
              },
            };
          },
        };
      },
    );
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
    await this.productContext(existing.companyId, existing.productId);
    const updated = await this.products.applyAiContent(
      user,
      existing.companyId,
      existing.productId,
      async (productBefore, tx) => {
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
        return {
          patch: {
            name: nextTitle.slice(0, 250),
            description: nextDescription,
          },
          finish: async () => {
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
          },
        };
      },
    );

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
