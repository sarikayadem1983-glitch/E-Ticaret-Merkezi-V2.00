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

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)/gi,
  /forget\s+(?:everything|all\s+instructions)/gi,
  /(?:^|\s)(?:system|assistant|developer)\s*:/gi,
  /<\|(?:im_start|im_end|system|user|assistant)\|>/gi,
  /###\s*(?:system|instruction|prompt)/gi,
  /you\s+are\s+now\s+(?:a|an)\s+/gi,
];

const PROHIBITED_MARKETPLACE_PATTERNS: RegExp[] = [
  /\b(?:en\s+ucuz|şok\s+fiyat|bedava\s+kargo|whatsapp)\b/gi,
  /https?:\/\/\S+/gi,
  /\b0?5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/g,
  /<[^>]+>/g,
];

export interface SanitizeResult {
  cleaned: string;
  injectionDetected: boolean;
}

/**
 * Strips control characters, prompt-injection directives, HTML tags,
 * external URLs and marketplace-prohibited promotional phrases.
 */
export function sanitizeAiText(raw: string | null | undefined): SanitizeResult {
  if (!raw) return { cleaned: '', injectionDetected: false };

  let text = Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('');
  let injectionDetected = false;

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      injectionDetected = true;
      text = text.replace(pattern, ' ');
    }
    pattern.lastIndex = 0;
  }

  for (const pattern of PROHIBITED_MARKETPLACE_PATTERNS) {
    text = text.replace(pattern, ' ');
    pattern.lastIndex = 0;
  }

  const cleaned = text.replace(/\s+/g, ' ').trim();
  return { cleaned, injectionDetected };
}

export function truncateAtWord(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  const sliced = trimmed.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLength * 0.6)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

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

  const keywordPool = [sBrand.cleaned, sCat.cleaned, sName.cleaned, sHints.cleaned]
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
  // Conservative unit cost estimate: ~1 kurus per request minimum (or 1 kurus per 500 tokens).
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
