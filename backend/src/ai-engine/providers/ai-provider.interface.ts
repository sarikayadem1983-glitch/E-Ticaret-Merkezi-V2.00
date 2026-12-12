import type {
  AiChannel,
  AiProviderCode,
  AiUsageMetrics,
  CategoryOption,
} from '../ai-engine.types.js';

export const AI_PROVIDER = Symbol('AI_PROVIDER');

export interface SanitizedCopyInput {
  channel: AiChannel;
  productName: string;
  currentDescription: string;
  brandName: string;
  categoryName: string;
  hints: string;
}

export interface ProviderCopyOutput {
  title: string;
  description: string;
  keywords: string[];
  usage: AiUsageMetrics;
}

export interface SanitizedImageAttributeInput {
  contentType: string;
  width: number;
  height: number;
  byteSize: number;
  productName: string;
  currentDescription: string;
  brandName: string;
  hints: string;
  availableCategories: CategoryOption[];
}

export interface ProviderImageAttributeOutput {
  color: { value: string | null; confidence: number };
  material: { value: string | null; confidence: number };
  category: {
    suggestedName: string | null;
    matchedCategoryId: string | null;
    confidence: number;
  };
  extraAttributes: Array<{ name: string; value: string; confidence: number }>;
  usage: AiUsageMetrics;
}

export interface AiProvider {
  readonly code: AiProviderCode;
  generateMarketplaceCopy(
    input: SanitizedCopyInput,
  ): Promise<ProviderCopyOutput>;
  extractImageAttributes(
    input: SanitizedImageAttributeInput,
  ): Promise<ProviderImageAttributeOutput>;
}
