import { ServiceUnavailableException } from '@nestjs/common';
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
  imageBytes?: Buffer;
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

export interface SanitizedBackgroundInput {
  imageBytes: Buffer;
  contentType: string;
}

/** IMG-03: `needs-provider` = this provider cannot do it offline; nothing was charged. */
export type ProviderBackgroundOutput =
  | {
      status: 'ready';
      image: Buffer;
      contentType: 'image/jpeg';
      width: number;
      height: number;
      usage: AiUsageMetrics;
    }
  | { status: 'needs-provider'; reason: string; usage: AiUsageMetrics };

export interface SanitizedQuestionInput {
  question: string;
  facts: string[];
}

export interface ProviderAnswerOutput {
  answer: string;
  usage: AiUsageMetrics;
}

/**
 * Provider error carrying whether the reserved quota slot may be refunded.
 * Only definitely-unreached calls (connection refused/DNS, 401, 403, 429) set
 * `refundable: true`. Timeouts, 5xx and malformed 2xx responses stay charged.
 */
export class AiProviderCallError extends ServiceUnavailableException {
  constructor(
    message: string,
    readonly refundable: boolean,
    readonly fallbackUsage?: {
      promptTokens: number;
      completionTokens: number;
      estimatedCostKurus: number;
    },
  ) {
    super({ code: 'AI_PROVIDER_UNAVAILABLE', message });
  }
}

export interface AiProvider {
  readonly code: AiProviderCode;
  generateMarketplaceCopy(
    input: SanitizedCopyInput,
  ): Promise<ProviderCopyOutput>;
  extractImageAttributes(
    input: SanitizedImageAttributeInput,
  ): Promise<ProviderImageAttributeOutput>;
  /** IMG-03: white-background version of a product image. Never returns the original's bytes unchanged as a result. */
  cleanBackground(
    input: SanitizedBackgroundInput,
  ): Promise<ProviderBackgroundOutput>;
  /** AIE-02: answers only from the given facts; says so when they do not contain the answer. */
  answerQuestion(input: SanitizedQuestionInput): Promise<ProviderAnswerOutput>;
}
