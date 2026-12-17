export const AI_CHANNELS = [
  'trendyol',
  'hepsiburada',
  'n11',
  'generic',
] as const;

export type AiChannel = (typeof AI_CHANNELS)[number];

export interface MarketplaceRule {
  channel: AiChannel;
  maxTitleLength: number;
  maxDescriptionLength: number;
  maxKeywords: number;
}

export const MARKETPLACE_RULES: Record<AiChannel, MarketplaceRule> = {
  trendyol: {
    channel: 'trendyol',
    maxTitleLength: 100,
    maxDescriptionLength: 2000,
    maxKeywords: 8,
  },
  hepsiburada: {
    channel: 'hepsiburada',
    maxTitleLength: 150,
    maxDescriptionLength: 3000,
    maxKeywords: 10,
  },
  n11: {
    channel: 'n11',
    maxTitleLength: 65,
    maxDescriptionLength: 2000,
    maxKeywords: 6,
  },
  generic: {
    channel: 'generic',
    maxTitleLength: 120,
    maxDescriptionLength: 2500,
    maxKeywords: 8,
  },
};

export type AiProviderCode = 'rule' | 'openai-compatible';

/**
 * Confidence threshold below which AIU-02 suggestions are flagged as lowConfidence
 * and explicitly marked for manual review.
 */
export const LOW_CONFIDENCE_THRESHOLD = 0.7;

/** Input length bounds enforced centrally by AiEngineService to cap upstream token spend. */
export const AI_INPUT_LIMITS = {
  maxProductName: 300,
  maxDescription: 4000,
  maxBrandName: 150,
  maxCategoryName: 150,
  maxHints: 500,
  maxCategories: 200,
  maxImageBytes: 10 * 1024 * 1024,
  maxQuestion: 500,
  maxFacts: 40,
  maxFactLength: 200,
  maxAnswer: 1000,
} as const;

export interface AiUsageMetrics {
  provider: AiProviderCode;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostKurus: number;
}

export interface AiQuotaSnapshot {
  period: string;
  limit: number;
  requestsCount: number;
  totalTokens: number;
  totalCostKurus: number;
  remainingRequests: number;
}

export interface MarketplaceCopyInput {
  /** Optional caller assertion; if provided, must match active TenantContext. */
  tenantId?: string;
  channel: AiChannel;
  productName: string;
  currentDescription?: string | null;
  brandName?: string | null;
  categoryName?: string | null;
  hints?: string | null;
}

export interface MarketplaceCopyResult {
  title: string;
  description: string;
  keywords: string[];
  model: string;
  provider: AiProviderCode;
  promptTokens: number;
  completionTokens: number;
  estimatedCostKurus: number;
  injectionDetected: boolean;
  redactedFieldCount: number;
}

export interface CategoryOption {
  id: string;
  name: string;
}

export interface ImageAttributeExtractionInput {
  /** Optional caller assertion; if provided, must match active TenantContext. */
  tenantId?: string;
  /**
   * Optional storage key validated against `tenants/<activeTenantId>/` prefix.
   * Never sent to external LLM providers and never echoed in output.
   */
  storageKey?: string;
  /**
   * Raw image bytes read by the caller module (e.g. via StorageService) so
   * `ai-engine` can perform real visual/pixel analysis without touching StorageService.
   */
  imageBytes?: Buffer;
  contentType: string;
  width: number;
  height: number;
  byteSize: number;
  productName?: string | null;
  currentDescription?: string | null;
  brandName?: string | null;
  hints?: string | null;
  availableCategories?: CategoryOption[];
}

export interface ScoredAttributeValue {
  value: string | null;
  confidence: number;
  lowConfidence: boolean;
}

export interface ScoredCategorySuggestion {
  suggestedName: string | null;
  matchedCategoryId: string | null;
  confidence: number;
  lowConfidence: boolean;
}

export interface ExtractedAttributeItem {
  name: string;
  value: string;
  confidence: number;
  lowConfidence: boolean;
}

export interface ImageAttributeExtractionResult {
  color: ScoredAttributeValue;
  material: ScoredAttributeValue;
  category: ScoredCategorySuggestion;
  attributes: ExtractedAttributeItem[];
  overallConfidence: number;
  lowConfidence: boolean;
  reviewRequired: boolean;
  warnings: string[];
  injectionDetected: boolean;
  redactedFieldCount: number;
  usage: AiUsageMetrics;
}

export interface BackgroundCleanInput {
  /** Optional caller assertion; if provided, must match active TenantContext. */
  tenantId?: string;
  /** Raw image bytes read by the caller module; `ai-engine` never touches storage. */
  imageBytes: Buffer;
  contentType: string;
}

/** IMG-03. `needs-provider`: the active provider cannot do this offline; no quota is kept. */
export type BackgroundCleanResult =
  | {
      status: 'ready';
      image: Buffer;
      contentType: 'image/jpeg';
      width: number;
      height: number;
      usage: AiUsageMetrics;
    }
  | { status: 'needs-provider'; reason: string; provider: AiProviderCode };

/** Shown whenever the supplied facts cannot answer the question. */
export const NO_INFO_ANSWER = 'Bu bilgi elimdeki verilerde yok.';

export interface AnswerQuestionInput {
  /** Optional caller assertion; if provided, must match active TenantContext. */
  tenantId?: string;
  question: string;
  /** Plain-text facts built by the calling module; the engine never reads other modules. */
  facts: string[];
}

export interface AnswerQuestionResult {
  answer: string;
  factsUsed: number;
  provider: AiProviderCode;
  model: string;
  usage: AiUsageMetrics;
  injectionDetected: boolean;
  redactedFieldCount: number;
}
