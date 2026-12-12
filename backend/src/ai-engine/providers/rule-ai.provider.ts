import { MARKETPLACE_RULES } from '../ai-engine.types.js';
import { truncateAtWord } from '../ai-guard.js';
import type {
  AiProvider,
  ProviderCopyOutput,
  ProviderImageAttributeOutput,
  SanitizedCopyInput,
  SanitizedImageAttributeInput,
} from './ai-provider.interface.js';

interface DictionaryEntry {
  canonical: string;
  aliases: string[];
}

const COLOR_DICTIONARY: DictionaryEntry[] = [
  { canonical: 'Siyah', aliases: ['siyah', 'black', 'antrasit', 'kömür'] },
  { canonical: 'Beyaz', aliases: ['beyaz', 'white', 'ekru', 'krem', 'fildişi'] },
  { canonical: 'Lacivert', aliases: ['lacivert', 'navy'] },
  { canonical: 'Mavi', aliases: ['mavi', 'blue', 'turkuaz', 'indigo', 'kot mavi'] },
  { canonical: 'Kırmızı', aliases: ['kırmızı', 'kirmizi', 'red', 'bordo', 'vişne'] },
  { canonical: 'Yeşil', aliases: ['yeşil', 'yesil', 'green', 'haki', 'zümrüt', 'mint'] },
  { canonical: 'Sarı', aliases: ['sarı', 'sari', 'yellow', 'hardal', 'altın'] },
  { canonical: 'Turuncu', aliases: ['turuncu', 'orange', 'kiremit', 'mercan'] },
  { canonical: 'Pembe', aliases: ['pembe', 'pink', 'pudra', 'fuşya'] },
  { canonical: 'Mor', aliases: ['mor', 'purple', 'lila', 'eflatun'] },
  { canonical: 'Gri', aliases: ['gri', 'gray', 'grey', 'gümüş', 'füme'] },
  { canonical: 'Kahverengi', aliases: ['kahverengi', 'brown', 'taba', 'bej', 'vizon', 'camel'] },
];

const MATERIAL_DICTIONARY: DictionaryEntry[] = [
  { canonical: 'Pamuk', aliases: ['pamuk', 'pamuklu', 'cotton', 'penye', 'organik pamuk'] },
  { canonical: 'Keten', aliases: ['keten', 'linen'] },
  { canonical: 'Yün', aliases: ['yün', 'yun', 'wool', 'kaşmir', 'merinos'] },
  { canonical: 'İpek', aliases: ['ipek', 'silk', 'saten'] },
  { canonical: 'Deri', aliases: ['deri', 'leather', 'süet', 'nubuk', 'suni deri'] },
  { canonical: 'Polyester', aliases: ['polyester', 'mikrofiber', 'polar'] },
  { canonical: 'Denim', aliases: ['denim', 'kot', 'jean'] },
  { canonical: 'Paslanmaz Çelik', aliases: ['çelik', 'celik', 'paslanmaz', 'stainless steel', 'metal'] },
  { canonical: 'Cam', aliases: ['cam', 'glass', 'borosilikat', 'kristal'] },
  { canonical: 'Seramik', aliases: ['seramik', 'porselen', 'ceramic', 'porcelain'] },
  { canonical: 'Ahşap', aliases: ['ahşap', 'ahsap', 'bambu', 'meşe', 'ceviz', 'wood'] },
  { canonical: 'Silikon', aliases: ['silikon', 'silicone', 'kauçuk'] },
  { canonical: 'Plastik', aliases: ['plastik', 'polipropilen', 'abs', 'bpa free'] },
];

const CATEGORY_HINTS: DictionaryEntry[] = [
  { canonical: 'Giyim / Tişört', aliases: ['tişört', 'tisort', 't-shirt', 'tshirt'] },
  { canonical: 'Giyim / Gömlek', aliases: ['gömlek', 'gomlek', 'shirt'] },
  { canonical: 'Giyim / Pantolon', aliases: ['pantolon', 'jean', 'kot', 'eşofman'] },
  { canonical: 'Giyim / Elbise', aliases: ['elbise', 'dress', 'tunik'] },
  { canonical: 'Giyim / Ceket & Mont', aliases: ['ceket', 'mont', 'kaban', 'hırka', 'kazak', 'sweatshirt'] },
  { canonical: 'Ayakkabı', aliases: ['ayakkabı', 'ayakkabi', 'sneaker', 'bot', 'sandalet', 'terlik'] },
  { canonical: 'Çanta & Aksesuar', aliases: ['çanta', 'canta', 'cüzdan', 'kemer', 'sırt çantası'] },
  { canonical: 'Ev & Mutfak', aliases: ['kupa', 'fincan', 'tencere', 'tava', 'tabak', 'bardak', 'termos'] },
  { canonical: 'Elektronik & Aksesuar', aliases: ['kulaklık', 'şarj', 'kablo', 'kılıf', 'powerbank', 'hoparlör'] },
  { canonical: 'Kozmetik & Kişisel Bakım', aliases: ['krem', 'serum', 'şampuan', 'parfüm', 'losyon'] },
];

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTr(text: string): string {
  return text.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
}

function findDictionaryMatches(
  corpus: string,
  entries: DictionaryEntry[],
): string[] {
  const normalized = normalizeTr(corpus);
  if (!normalized) return [];

  const matched: string[] = [];
  for (const entry of entries) {
    const hit = entry.aliases.some((alias) => {
      const escaped = escapeRegex(normalizeTr(alias));
      const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'u');
      return re.test(normalized);
    });
    if (hit) matched.push(entry.canonical);
  }
  return matched;
}

function roundConfidence(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Deterministic zero-external-call provider (`AI_PROVIDER=rule`).
 * Preserves AIU-01/03 rule-engine-v1 copy generation and provides
 * structured, confidence-scored attribute extraction for AIU-02.
 */
export class RuleAiProvider implements AiProvider {
  readonly code = 'rule' as const;

  async generateMarketplaceCopy(
    input: SanitizedCopyInput,
  ): Promise<ProviderCopyOutput> {
    const rule = MARKETPLACE_RULES[input.channel];

    const titleParts = [
      input.brandName,
      input.productName,
      input.categoryName,
    ].filter((part) => part.length > 0);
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
      input.currentDescription
        ? `Ürün Özellikleri: ${input.currentDescription}`
        : 'Günlük kullanım için özenle seçilmiş, yüksek kalite standartlarına uygun ürün.',
    ];
    if (input.hints) {
      descSections.push(`Öne Çıkan Detaylar: ${input.hints}`);
    }
    if (input.categoryName) {
      descSections.push(`Kategori: ${input.categoryName}`);
    }
    const description = truncateAtWord(
      descSections.join('\n\n'),
      rule.maxDescriptionLength,
    );

    const keywordPool = [
      input.brandName,
      input.categoryName,
      input.productName,
      input.hints,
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
      input.productName.length +
      input.currentDescription.length +
      input.brandName.length +
      input.categoryName.length +
      input.hints.length;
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
      usage: {
        provider: this.code,
        model: 'rule-engine-v1',
        promptTokens,
        completionTokens,
        estimatedCostKurus,
      },
    };
  }

  async extractImageAttributes(
    input: SanitizedImageAttributeInput,
  ): Promise<ProviderImageAttributeOutput> {
    const corpus = [
      input.productName,
      input.currentDescription,
      input.brandName,
      input.hints,
    ]
      .filter(Boolean)
      .join(' ');

    // Image resolution factor slightly penalizes very small thumbnails (< 400px).
    const minDim = Math.min(input.width, input.height);
    const resolutionFactor = minDim >= 600 ? 1 : minDim >= 400 ? 0.92 : 0.78;

    const colorMatches = findDictionaryMatches(corpus, COLOR_DICTIONARY);
    const color =
      colorMatches.length === 1
        ? {
            value: colorMatches[0],
            confidence: roundConfidence(0.86 * resolutionFactor),
          }
        : colorMatches.length > 1
          ? {
              value: colorMatches[0],
              // Ambiguous multiple colors -> intentionally below 0.70 threshold
              confidence: roundConfidence(0.58 * resolutionFactor),
            }
          : { value: null, confidence: roundConfidence(0.25 * resolutionFactor) };

    const materialMatches = findDictionaryMatches(corpus, MATERIAL_DICTIONARY);
    const material =
      materialMatches.length === 1
        ? {
            value: materialMatches[0],
            confidence: roundConfidence(0.84 * resolutionFactor),
          }
        : materialMatches.length > 1
          ? {
              value: materialMatches[0],
              confidence: roundConfidence(0.56 * resolutionFactor),
            }
          : { value: null, confidence: roundConfidence(0.25 * resolutionFactor) };

    // Match against caller-supplied categories first (no direct DB access!)
    const normalizedCorpus = normalizeTr(corpus);
    let matchedCat: { id: string; name: string; score: number } | null = null;
    for (const cat of input.availableCategories) {
      const catNorm = normalizeTr(cat.name);
      if (!catNorm) continue;
      if (normalizedCorpus.includes(catNorm)) {
        const score = roundConfidence(0.88 * resolutionFactor);
        if (!matchedCat || score > matchedCat.score) {
          matchedCat = { id: cat.id, name: cat.name, score };
        }
        continue;
      }
      const catTokens = catNorm.split(/\s+/).filter((t) => t.length >= 3);
      const tokenHits = catTokens.filter((t) => normalizedCorpus.includes(t));
      if (tokenHits.length > 0 && catTokens.length > 0) {
        const ratio = tokenHits.length / catTokens.length;
        const score = roundConfidence((0.5 + 0.32 * ratio) * resolutionFactor);
        if (!matchedCat || score > matchedCat.score) {
          matchedCat = { id: cat.id, name: cat.name, score };
        }
      }
    }

    const fallbackCategoryHits = findDictionaryMatches(corpus, CATEGORY_HINTS);
    const category = matchedCat
      ? {
          suggestedName: matchedCat.name,
          matchedCategoryId: matchedCat.id,
          confidence: matchedCat.score,
        }
      : fallbackCategoryHits.length > 0
        ? {
            suggestedName: fallbackCategoryHits[0],
            matchedCategoryId: null,
            confidence: roundConfidence(0.64 * resolutionFactor),
          }
        : {
            suggestedName: null,
            matchedCategoryId: null,
            confidence: roundConfidence(0.2 * resolutionFactor),
          };

    const extraAttributes: Array<{
      name: string;
      value: string;
      confidence: number;
    }> = [];
    const aspectRatio =
      input.height > 0 ? input.width / input.height : 1;
    const orientation =
      Math.abs(aspectRatio - 1) <= 0.12
        ? 'Kare (1:1)'
        : aspectRatio > 1
          ? 'Yatay'
          : 'Dikey';
    extraAttributes.push({
      name: 'Görsel Oranı',
      value: orientation,
      confidence: 0.95,
    });

    const promptTokens = Math.max(40, Math.ceil(corpus.length / 4) + 60);
    const completionTokens = 45;
    const estimatedCostKurus = Math.max(
      1,
      Math.ceil((promptTokens + completionTokens) / 500),
    );

    return {
      color,
      material,
      category,
      extraAttributes,
      usage: {
        provider: this.code,
        model: 'rule-vision-v1',
        promptTokens,
        completionTokens,
        estimatedCostKurus,
      },
    };
  }
}
