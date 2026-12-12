import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  LOW_CONFIDENCE_THRESHOLD,
  type AiQuotaSnapshot,
  type ExtractedAttributeItem,
  type ImageAttributeExtractionInput,
  type ImageAttributeExtractionResult,
  type MarketplaceCopyInput,
  type MarketplaceCopyResult,
} from './ai-engine.types.js';
import {
  assertTenantPayloadIsolation,
  sanitizeAiOutput,
  sanitizeAiText,
} from './ai-guard.js';
import { AiQuotaService } from './ai-quota.service.js';
import {
  AI_PROVIDER,
  type AiProvider,
} from './providers/ai-provider.interface.js';

function roundConfidence(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * AIE-01 core facade:
 * - Provider-agnostic LLM execution
 * - Cross-tenant payload isolation + prompt injection + DLP protection (input & output)
 * - Atomic pre-call tenant quota reservation & cost accounting (`ai_usage_ledger`)
 * - Strictly zero access to other modules' tables; outputs are suggestions only.
 */
@Injectable()
export class AiEngineService {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly quota: AiQuotaService,
  ) {}

  getUsage(period?: string): Promise<AiQuotaSnapshot> {
    return this.quota.getUsage(period);
  }

  getMonthlyLimit(): number {
    return this.quota.getMonthlyLimit();
  }

  /**
   * Generates a sanitized marketplace copy suggestion (title/description/keywords).
   * Atomically reserves a quota slot BEFORE invoking the provider (preventing TOCTOU
   * credit burn) and throws 403 `AI_QUOTA_EXCEEDED` when the tenant quota is full.
   */
  async generateMarketplaceSuggestion(
    input: MarketplaceCopyInput,
  ): Promise<MarketplaceCopyResult> {
    const result = await this.tryGenerateMarketplaceSuggestion(input);
    if (!result) {
      const limit = this.quota.getMonthlyLimit();
      throw new ForbiddenException({
        code: 'AI_QUOTA_EXCEEDED',
        message: `Aylık AI öneri kotası (${limit}) doldu`,
      });
    }
    return result;
  }

  /**
   * Quota-aware variant for bulk jobs (AIU-03): returns `null` cleanly when
   * no quota slot can be atomically reserved.
   */
  async tryGenerateMarketplaceSuggestion(
    input: MarketplaceCopyInput,
  ): Promise<MarketplaceCopyResult | null> {
    const activeTenantId = TenantContext.requireTenantId();
    assertTenantPayloadIsolation(activeTenantId, {
      tenantId: input.tenantId,
      texts: [
        input.productName,
        input.currentDescription,
        input.brandName,
        input.categoryName,
        input.hints,
      ],
    });

    const reserved = await this.quota.reserveSlot();
    if (!reserved) return null;

    const sName = sanitizeAiText(input.productName);
    const sDesc = sanitizeAiText(input.currentDescription);
    const sBrand = sanitizeAiText(input.brandName);
    const sCat = sanitizeAiText(input.categoryName);
    const sHints = sanitizeAiText(input.hints);

    const injectionDetected =
      sName.injectionDetected ||
      sDesc.injectionDetected ||
      sBrand.injectionDetected ||
      sCat.injectionDetected ||
      sHints.injectionDetected;

    let redactedFieldCount =
      sName.redactedCount +
      sDesc.redactedCount +
      sBrand.redactedCount +
      sCat.redactedCount +
      sHints.redactedCount;

    let output;
    try {
      output = await this.provider.generateMarketplaceCopy({
        channel: input.channel,
        productName: sName.cleaned,
        currentDescription: sDesc.cleaned,
        brandName: sBrand.cleaned,
        categoryName: sCat.cleaned,
        hints: sHints.cleaned,
      });
    } catch (err) {
      await this.quota.releaseSlot().catch(() => {});
      throw err;
    }

    const outTitle = sanitizeAiOutput(output.title);
    const outDesc = sanitizeAiOutput(output.description);
    redactedFieldCount += outTitle.redactedCount + outDesc.redactedCount;

    const keywords: string[] = [];
    for (const kw of output.keywords) {
      const sanitizedKw = sanitizeAiOutput(kw);
      redactedFieldCount += sanitizedKw.redactedCount;
      if (sanitizedKw.cleaned) keywords.push(sanitizedKw.cleaned);
    }

    await this.quota.recordUsage({
      promptTokens: output.usage.promptTokens,
      completionTokens: output.usage.completionTokens,
      estimatedCostKurus: output.usage.estimatedCostKurus,
    });

    return {
      title: outTitle.cleaned,
      description: outDesc.cleaned,
      keywords,
      model: output.usage.model,
      provider: output.usage.provider,
      promptTokens: output.usage.promptTokens,
      completionTokens: output.usage.completionTokens,
      estimatedCostKurus: output.usage.estimatedCostKurus,
      injectionDetected,
      redactedFieldCount,
    };
  }

  /**
   * AIU-02: Extracts color, material and category suggestions from product image
   * metadata and context. Flags low-confidence fields clearly for human review.
   */
  async extractImageAttributes(
    input: ImageAttributeExtractionInput,
  ): Promise<ImageAttributeExtractionResult> {
    const activeTenantId = TenantContext.requireTenantId();
    assertTenantPayloadIsolation(activeTenantId, {
      tenantId: input.tenantId,
      storageKey: input.storageKey,
      texts: [
        input.productName,
        input.currentDescription,
        input.brandName,
        input.hints,
      ],
    });

    await this.quota.reserveSlotOrThrow();

    const sName = sanitizeAiText(input.productName);
    const sDesc = sanitizeAiText(input.currentDescription);
    const sBrand = sanitizeAiText(input.brandName);
    const sHints = sanitizeAiText(input.hints);

    const injectionDetected =
      sName.injectionDetected ||
      sDesc.injectionDetected ||
      sBrand.injectionDetected ||
      sHints.injectionDetected;

    let redactedFieldCount =
      sName.redactedCount +
      sDesc.redactedCount +
      sBrand.redactedCount +
      sHints.redactedCount;

    const sanitizedCategories = (input.availableCategories ?? [])
      .slice(0, 100)
      .map((c) => ({
        id: c.id,
        name: sanitizeAiText(c.name).cleaned,
      }))
      .filter((c) => c.name.length > 0);
    const allowedCategoryIds = new Set(sanitizedCategories.map((c) => c.id));

    let raw;
    try {
      raw = await this.provider.extractImageAttributes({
        contentType: input.contentType,
        width: input.width,
        height: input.height,
        byteSize: input.byteSize,
        productName: sName.cleaned,
        currentDescription: sDesc.cleaned,
        brandName: sBrand.cleaned,
        hints: sHints.cleaned,
        availableCategories: sanitizedCategories,
      });
    } catch (err) {
      await this.quota.releaseSlot().catch(() => {});
      throw err;
    }

    const cleanColor = raw.color.value ? sanitizeAiOutput(raw.color.value) : null;
    const cleanMaterial = raw.material.value
      ? sanitizeAiOutput(raw.material.value)
      : null;
    const cleanCatName = raw.category.suggestedName
      ? sanitizeAiOutput(raw.category.suggestedName)
      : null;

    redactedFieldCount +=
      (cleanColor?.redactedCount ?? 0) +
      (cleanMaterial?.redactedCount ?? 0) +
      (cleanCatName?.redactedCount ?? 0);

    const colorConf = roundConfidence(raw.color.confidence);
    const materialConf = roundConfidence(raw.material.confidence);
    const categoryConf = roundConfidence(raw.category.confidence);

    const colorLow =
      !cleanColor?.cleaned || colorConf < LOW_CONFIDENCE_THRESHOLD;
    const materialLow =
      !cleanMaterial?.cleaned || materialConf < LOW_CONFIDENCE_THRESHOLD;
    const categoryLow =
      !cleanCatName?.cleaned || categoryConf < LOW_CONFIDENCE_THRESHOLD;

    // Provider-independent allowlist enforcement on matchedCategoryId
    const verifiedCategoryId =
      raw.category.matchedCategoryId &&
      allowedCategoryIds.has(raw.category.matchedCategoryId)
        ? raw.category.matchedCategoryId
        : null;

    const attributes: ExtractedAttributeItem[] = [];
    if (cleanColor?.cleaned) {
      attributes.push({
        name: 'Renk',
        value: cleanColor.cleaned,
        confidence: colorConf,
        lowConfidence: colorLow,
      });
    }
    if (cleanMaterial?.cleaned) {
      attributes.push({
        name: 'Materyal',
        value: cleanMaterial.cleaned,
        confidence: materialConf,
        lowConfidence: materialLow,
      });
    }
    if (cleanCatName?.cleaned) {
      attributes.push({
        name: 'Kategori',
        value: cleanCatName.cleaned,
        confidence: categoryConf,
        lowConfidence: categoryLow,
      });
    }
    for (const extra of raw.extraAttributes) {
      const sExtraName = sanitizeAiOutput(extra.name);
      const sExtraVal = sanitizeAiOutput(extra.value);
      redactedFieldCount += sExtraName.redactedCount + sExtraVal.redactedCount;
      if (!sExtraName.cleaned || !sExtraVal.cleaned) continue;
      const conf = roundConfidence(extra.confidence);
      attributes.push({
        name: sExtraName.cleaned,
        value: sExtraVal.cleaned,
        confidence: conf,
        lowConfidence: conf < LOW_CONFIDENCE_THRESHOLD,
      });
    }

    const overallConfidence = roundConfidence(
      (colorConf + materialConf + categoryConf) / 3,
    );
    const lowConfidence =
      overallConfidence < LOW_CONFIDENCE_THRESHOLD ||
      colorLow ||
      materialLow ||
      categoryLow;

    const warnings: string[] = [];
    if (colorLow) {
      warnings.push(
        cleanColor?.cleaned
          ? 'Renk önerisinin güven skoru düşük; uygulamadan önce manuel doğrulayın.'
          : 'Görsel ve ürün bilgisinden renk net olarak tespit edilemedi.',
      );
    }
    if (materialLow) {
      warnings.push(
        cleanMaterial?.cleaned
          ? 'Materyal önerisinin güven skoru düşük; uygulamadan önce manuel doğrulayın.'
          : 'Görsel ve ürün bilgisinden materyal net olarak tespit edilemedi.',
      );
    }
    if (categoryLow) {
      warnings.push(
        cleanCatName?.cleaned
          ? 'Kategori önerisinin güven skoru düşük; uygulamadan önce kontrol edin.'
          : 'Katalog kategorileriyle eşleşen bir kategori tespit edilemedi.',
      );
    }
    if (Math.min(input.width, input.height) < 400) {
      warnings.push(
        'Görsel çözünürlüğü düşük (< 400px); özellik çıkarım doğruluğu sınırlı olabilir.',
      );
    }

    await this.quota.recordUsage({
      promptTokens: raw.usage.promptTokens,
      completionTokens: raw.usage.completionTokens,
      estimatedCostKurus: raw.usage.estimatedCostKurus,
    });

    return {
      color: {
        value: cleanColor?.cleaned || null,
        confidence: colorConf,
        lowConfidence: colorLow,
      },
      material: {
        value: cleanMaterial?.cleaned || null,
        confidence: materialConf,
        lowConfidence: materialLow,
      },
      category: {
        suggestedName: cleanCatName?.cleaned || null,
        matchedCategoryId: verifiedCategoryId,
        confidence: categoryConf,
        lowConfidence: categoryLow,
      },
      attributes,
      overallConfidence,
      lowConfidence,
      reviewRequired: lowConfidence,
      warnings,
      injectionDetected,
      redactedFieldCount,
      usage: raw.usage,
    };
  }
}
