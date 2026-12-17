import {
  ForbiddenException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  AI_INPUT_LIMITS,
  LOW_CONFIDENCE_THRESHOLD,
  type AiQuotaSnapshot,
  type AnswerQuestionInput,
  type AnswerQuestionResult,
  NO_INFO_ANSWER,
  type BackgroundCleanInput,
  type BackgroundCleanResult,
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
  AiProviderCallError,
  type AiProvider,
} from './providers/ai-provider.interface.js';

function roundConfidence(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

function capText(raw: string | null | undefined, max: number): string {
  if (!raw) return '';
  return raw.length > max ? raw.slice(0, max) : raw;
}

/**
 * AIE-01 core facade:
 * - Provider-agnostic LLM execution with strict input length bounds
 * - Cross-tenant payload isolation + prompt injection + input/output DLP & marketplace filtering
 * - Atomic pre-call tenant quota reservation & cost accounting (`ai_usage_ledger`)
 *   with month-boundary period pinning and refundable vs non-refundable failure accounting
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

  private async handleProviderError(
    period: string,
    err: unknown,
  ): Promise<never> {
    if (err instanceof AiProviderCallError) {
      if (err.refundable) {
        await this.quota.releaseSlot(period).catch(() => {});
      } else if (err.fallbackUsage) {
        await this.quota
          .recordUsage(period, err.fallbackUsage)
          .catch(() => {});
      }
    }
    // Unknown/unclassified errors keep the slot reserved (fail-closed against free retries).
    throw err;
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

    const { reserved, period } = await this.quota.reserveSlot();
    if (!reserved) return null;

    const sName = sanitizeAiText(
      capText(input.productName, AI_INPUT_LIMITS.maxProductName),
    );
    const sDesc = sanitizeAiText(
      capText(input.currentDescription, AI_INPUT_LIMITS.maxDescription),
    );
    const sBrand = sanitizeAiText(
      capText(input.brandName, AI_INPUT_LIMITS.maxBrandName),
    );
    const sCat = sanitizeAiText(
      capText(input.categoryName, AI_INPUT_LIMITS.maxCategoryName),
    );
    const sHints = sanitizeAiText(
      capText(input.hints, AI_INPUT_LIMITS.maxHints),
    );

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
      return await this.handleProviderError(period, err);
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

    await this.quota.recordUsage(period, {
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
   * AIU-02: Extracts color, material and category suggestions from real product
   * image bytes and context. Flags low-confidence fields clearly for human review.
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

    if (
      input.imageBytes &&
      input.imageBytes.byteLength > AI_INPUT_LIMITS.maxImageBytes
    ) {
      throw new UnprocessableEntityException({
        code: 'AI_IMAGE_TOO_LARGE',
        message: 'Görsel boyutu AI analiz sınırını aşıyor',
      });
    }

    const period = await this.quota.reserveSlotOrThrow();

    const sName = sanitizeAiText(
      capText(input.productName, AI_INPUT_LIMITS.maxProductName),
    );
    const sDesc = sanitizeAiText(
      capText(input.currentDescription, AI_INPUT_LIMITS.maxDescription),
    );
    const sBrand = sanitizeAiText(
      capText(input.brandName, AI_INPUT_LIMITS.maxBrandName),
    );
    const sHints = sanitizeAiText(
      capText(input.hints, AI_INPUT_LIMITS.maxHints),
    );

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
      .slice(0, AI_INPUT_LIMITS.maxCategories)
      .map((c) => ({
        id: c.id,
        name: sanitizeAiText(capText(c.name, AI_INPUT_LIMITS.maxCategoryName))
          .cleaned,
      }))
      .filter((c) => c.name.length > 0);
    const categoryNameById = new Map(
      sanitizedCategories.map((c) => [c.id, c.name]),
    );

    let raw;
    try {
      raw = await this.provider.extractImageAttributes({
        imageBytes: input.imageBytes,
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
      return await this.handleProviderError(period, err);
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

    // Provider-independent allowlist & consistency enforcement on matchedCategoryId:
    // if matchedCategoryId is valid, align suggestedName to the authoritative catalog category name.
    const verifiedCategoryId =
      raw.category.matchedCategoryId &&
      categoryNameById.has(raw.category.matchedCategoryId)
        ? raw.category.matchedCategoryId
        : null;
    const authoritativeCatName = verifiedCategoryId
      ? (categoryNameById.get(verifiedCategoryId) ?? null)
      : cleanCatName?.cleaned || null;

    const colorConf = roundConfidence(raw.color.confidence);
    const materialConf = roundConfidence(raw.material.confidence);
    const categoryConf = roundConfidence(raw.category.confidence);

    const colorLow =
      !cleanColor?.cleaned || colorConf < LOW_CONFIDENCE_THRESHOLD;
    const materialLow =
      !cleanMaterial?.cleaned || materialConf < LOW_CONFIDENCE_THRESHOLD;
    const categoryLow =
      !authoritativeCatName || categoryConf < LOW_CONFIDENCE_THRESHOLD;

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
    if (authoritativeCatName) {
      attributes.push({
        name: 'Kategori',
        value: authoritativeCatName,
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
    if (this.provider.code === 'rule') {
      warnings.push(
        'Kural sağlayıcısı görselden yalnız rengi okur; materyal ve kategori ürün metninden tahmin edilir.',
      );
    }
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
        authoritativeCatName
          ? 'Kategori önerisinin güven skoru düşük; uygulamadan önce kontrol edin.'
          : 'Katalog kategorileriyle eşleşen bir kategori tespit edilemedi.',
      );
    }
    if (Math.min(input.width, input.height) < 400) {
      warnings.push(
        'Görsel çözünürlüğü düşük (< 400px); özellik çıkarım doğruluğu sınırlı olabilir.',
      );
    }

    await this.quota.recordUsage(period, {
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
        suggestedName: authoritativeCatName,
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

  /**
   * IMG-03: white-background version of an image. One quota slot is reserved
   * first; when the provider cannot do the job (`needs-provider`) the slot is
   * given back. The caller keeps the original: this returns new bytes only.
   */
  async cleanBackground(
    input: BackgroundCleanInput,
  ): Promise<BackgroundCleanResult> {
    const activeTenantId = TenantContext.requireTenantId();
    assertTenantPayloadIsolation(activeTenantId, {
      tenantId: input.tenantId,
      texts: [],
    });
    if (input.imageBytes.byteLength > AI_INPUT_LIMITS.maxImageBytes) {
      throw new UnprocessableEntityException({
        code: 'AI_IMAGE_TOO_LARGE',
        message: 'Görsel boyutu AI analiz sınırını aşıyor',
      });
    }
    const period = await this.quota.reserveSlotOrThrow();
    let out;
    try {
      out = await this.provider.cleanBackground({
        imageBytes: input.imageBytes,
        contentType: input.contentType,
      });
    } catch (err) {
      return await this.handleProviderError(period, err);
    }
    if (out.status === 'needs-provider') {
      await this.quota.releaseSlot(period).catch(() => {});
      return {
        status: 'needs-provider',
        reason: out.reason,
        provider: this.provider.code,
      };
    }
    await this.quota.recordUsage(period, {
      promptTokens: out.usage.promptTokens,
      completionTokens: out.usage.completionTokens,
      estimatedCostKurus: out.usage.estimatedCostKurus,
    });
    return {
      status: 'ready',
      image: out.image,
      contentType: out.contentType,
      width: out.width,
      height: out.height,
      usage: out.usage,
    };
  }
  /**
   * AIE-02: read-only question answering over facts supplied by the caller.
   * Same flow as copy generation: tenant isolation, input sanitising, quota
   * reservation before the call, refund/charge on failure, output cleaning.
   * With no usable facts nothing is sent and no quota is used.
   */
  async answerQuestion(
    input: AnswerQuestionInput,
  ): Promise<AnswerQuestionResult> {
    const activeTenantId = TenantContext.requireTenantId();
    const rawFacts = (input.facts ?? []).slice(0, AI_INPUT_LIMITS.maxFacts);
    assertTenantPayloadIsolation(activeTenantId, {
      tenantId: input.tenantId,
      texts: [input.question, ...rawFacts],
    });

    const sQuestion = sanitizeAiText(
      capText(input.question, AI_INPUT_LIMITS.maxQuestion),
    );
    let injectionDetected = sQuestion.injectionDetected;
    let redactedFieldCount = sQuestion.redactedCount;
    const facts: string[] = [];
    for (const raw of rawFacts) {
      const s = sanitizeAiText(capText(raw, AI_INPUT_LIMITS.maxFactLength));
      injectionDetected ||= s.injectionDetected;
      redactedFieldCount += s.redactedCount;
      if (s.cleaned) facts.push(s.cleaned);
    }

    if (!sQuestion.cleaned || facts.length === 0) {
      return {
        answer: NO_INFO_ANSWER,
        factsUsed: 0,
        provider: this.provider.code,
        model: 'none',
        usage: {
          provider: this.provider.code,
          model: 'none',
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostKurus: 0,
        },
        injectionDetected,
        redactedFieldCount,
      };
    }

    const period = await this.quota.reserveSlotOrThrow();
    let out;
    try {
      out = await this.provider.answerQuestion({
        question: sQuestion.cleaned,
        facts,
      });
    } catch (err) {
      return await this.handleProviderError(period, err);
    }

    const cleaned = sanitizeAiOutput(out.answer);
    redactedFieldCount += cleaned.redactedCount;
    const answer =
      capText(cleaned.cleaned, AI_INPUT_LIMITS.maxAnswer) || NO_INFO_ANSWER;

    await this.quota.recordUsage(period, {
      promptTokens: out.usage.promptTokens,
      completionTokens: out.usage.completionTokens,
      estimatedCostKurus: out.usage.estimatedCostKurus,
    });

    return {
      answer,
      factsUsed: facts.length,
      provider: out.usage.provider,
      model: out.usage.model,
      usage: out.usage,
      injectionDetected,
      redactedFieldCount,
    };
  }
}
