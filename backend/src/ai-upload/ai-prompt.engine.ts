import {
  AI_CHANNELS,
  MARKETPLACE_RULES,
  type AiChannel,
  type MarketplaceRule,
} from '../ai-engine/ai-engine.types.js';
import {
  sanitizeAiText,
  truncateAtWord,
  type SanitizeResult,
} from '../ai-engine/ai-guard.js';

export {
  AI_CHANNELS,
  MARKETPLACE_RULES,
  sanitizeAiText,
  truncateAtWord,
  type AiChannel,
  type MarketplaceRule,
  type SanitizeResult,
};

export interface SuggestionInput {
  channel: AiChannel;
  productName: string;
  currentDescription?: string | null;
  brandName?: string | null;
  categoryName?: string | null;
  hints?: string | null;
}

export interface GeneratedSuggestion {
  title: string;
  description: string;
  keywords: string[];
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostKurus: number;
  injectionDetected: boolean;
}

/**
 * Synchronous deterministic wrapper preserved for unit tests and backwards compatibility.
 * Production flows use `AiEngineService.generateMarketplaceSuggestion()`.
 */
export function generateMarketplaceSuggestion(
  input: SuggestionInput,
): GeneratedSuggestion {
  const rule = MARKETPLACE_RULES[input.channel];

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

  const titleParts = [sBrand.cleaned, sName.cleaned, sCat.cleaned].filter(
    (part) => part.length > 0,
  );
  const dedupedTitleParts: string[] = [];
  for (const part of titleParts) {
    if (
      !dedupedTitleParts.some((existing) =>
        existing.toLowerCase().includes(part.toLowerCase()),
      )
    ) {
      dedupedTitleParts.push(part);
    }
  }
  const rawTitle = dedupedTitleParts.join(' - ') || 'Ürün';
  const title = truncateAtWord(rawTitle, rule.maxTitleLength);

  const descSections: string[] = [
    `${title}`,
    sDesc.cleaned
      ? `Ürün Özellikleri: ${sDesc.cleaned}`
      : 'Günlük kullanım için özenle seçilmiş, yüksek kalite standartlarına uygun ürün.',
  ];
  if (sHints.cleaned) {
    descSections.push(`Öne Çıkan Detaylar: ${sHints.cleaned}`);
  }
  if (sCat.cleaned) {
    descSections.push(`Kategori: ${sCat.cleaned}`);
  }
  const description = truncateAtWord(
    descSections.join('\n\n'),
    rule.maxDescriptionLength,
  );

  const keywordPool = [
    sBrand.cleaned,
    sCat.cleaned,
    sName.cleaned,
    sHints.cleaned,
  ]
    .join(' ')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const keywords: string[] = [];
  for (const word of keywordPool) {
    if (!keywords.includes(word)) {
      keywords.push(word);
      if (keywords.length >= rule.maxKeywords) break;
    }
  }

  const promptChars =
    sName.cleaned.length +
    sDesc.cleaned.length +
    sBrand.cleaned.length +
    sCat.cleaned.length +
    sHints.cleaned.length;
  const completionChars =
    title.length + description.length + keywords.join(',').length;

  const promptTokens = Math.max(20, Math.ceil(promptChars / 4) + 25);
  const completionTokens = Math.max(30, Math.ceil(completionChars / 4) + 15);
  const estimatedCostKurus = Math.max(
    1,
    Math.ceil((promptTokens + completionTokens) / 500),
  );

  return {
    title,
    description,
    keywords,
    model: 'rule-engine-v1',
    promptTokens,
    completionTokens,
    estimatedCostKurus,
    injectionDetected,
  };
}
