import sharp from 'sharp';
import { MARKETPLACE_RULES, NO_INFO_ANSWER } from '../ai-engine.types.js';
import { truncateAtWord } from '../ai-guard.js';
import type {
  AiProvider,
  ProviderCopyOutput,
  ProviderAnswerOutput,
  ProviderBackgroundOutput,
  ProviderImageAttributeOutput,
  SanitizedBackgroundInput,
  SanitizedCopyInput,
  SanitizedImageAttributeInput,
  SanitizedQuestionInput,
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

/** Unicode word-boundary matcher so "Bot" never matches "Robot". */
function hasWordMatch(normalizedCorpus: string, phrase: string): boolean {
  const escaped = escapeRegex(normalizeTr(phrase));
  if (!escaped) return false;
  const re = new RegExp(
    `(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`,
    'u',
  );
  return re.test(normalizedCorpus);
}

function findDictionaryMatches(
  corpus: string,
  entries: DictionaryEntry[],
): string[] {
  const normalized = normalizeTr(corpus);
  if (!normalized) return [];

  const matched: string[] = [];
  for (const entry of entries) {
    if (entry.aliases.some((alias) => hasWordMatch(normalized, alias))) {
      matched.push(entry.canonical);
    }
  }
  return matched;
}

function roundConfidence(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

function rgbToTurkishColor(r: number, g: number, b: number): string {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const v = max;
  const s = max === 0 ? 0 : delta / max;

  if (v < 0.2) return 'Siyah';
  if (s < 0.14) {
    if (v > 0.85) return 'Beyaz';
    return 'Gri';
  }

  let h = 0;
  if (delta > 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  if (h < 15 || h >= 345) return v < 0.5 ? 'Kahverengi' : 'Kırmızı';
  if (h < 42) return v < 0.55 ? 'Kahverengi' : 'Turuncu';
  if (h < 68) return 'Sarı';
  if (h < 165) return 'Yeşil';
  if (h < 250) return v < 0.45 ? 'Lacivert' : 'Mavi';
  if (h < 305) return 'Mor';
  return 'Pembe';
}

/** Below this share of the center, a color on a bright background is not trusted alone. */
const MIN_FOREGROUND_RATIO = 0.25;

interface VisualColorAnalysis {
  dominantColor: string;
  dominanceRatio: number;
  brightBackground: boolean;
  /** Share of the center that differs from a bright background; 1 without one. */
  foregroundRatio: number;
}

/**
 * Inspects actual image pixels using sharp: samples the center foreground region
 * (and checks whether border pixels form a clean white/light studio background).
 */
async function analyzeImagePixels(
  imageBytes: Buffer,
): Promise<VisualColorAnalysis | null> {
  try {
    const size = 48;
    const raw = await sharp(imageBytes)
      .flatten({ background: '#ffffff' })
      .resize(size, size, { fit: 'fill' })
      .raw()
      .toBuffer();

    if (raw.length < size * size * 3) return null;

    // Inspect border pixels for studio white/light background detection
    let borderLight = 0;
    let borderTotal = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (x > 2 && x < size - 3 && y > 2 && y < size - 3) continue;
        const idx = (y * size + x) * 3;
        const r = raw[idx];
        const g = raw[idx + 1];
        const b = raw[idx + 2];
        borderTotal++;
        if (r > 235 && g > 235 && b > 235) borderLight++;
      }
    }
    const brightBackground = borderTotal > 0 && borderLight / borderTotal > 0.75;

    // Sample center 60% foreground region
    const start = Math.floor(size * 0.2);
    const end = Math.ceil(size * 0.8);
    const center: number[] = [];
    for (let y = start; y < end; y++) {
      for (let x = start; x < end; x++) center.push((y * size + x) * 3);
    }
    // On a studio background, count only what is not the background. If almost
    // nothing is left the product itself may be white: keep everything.
    const foreground = brightBackground
      ? center.filter((i) => Math.min(raw[i], raw[i + 1], raw[i + 2]) <= 235)
      : center;
    const pixels =
      foreground.length >= center.length * 0.03 ? foreground : center;
    const counts = new Map<string, number>();
    for (const i of pixels) {
      const color = rgbToTurkishColor(raw[i], raw[i + 1], raw[i + 2]);
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    const sampled = pixels.length;

    if (sampled === 0) return null;
    let dominantColor = 'Gri';
    let maxCount = 0;
    for (const [color, count] of counts.entries()) {
      if (count > maxCount) {
        dominantColor = color;
        maxCount = count;
      }
    }
    return {
      dominantColor,
      dominanceRatio: maxCount / sampled,
      brightBackground,
      foregroundRatio: foreground.length / center.length,
    };
  } catch {
    return null;
  }
}

/** Whole facts only: an answer is never cut in the middle of a sentence. */
const RULE_ANSWER_MAX = 900;
function joinWithin(facts: string[], max: number): string {
  let out = '';
  for (const f of facts) {
    const next = out ? `${out} ${f}` : f;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/** AIE-02: question keyword -> marker that selects the matching facts. */
const QUESTION_TOPICS: Array<{ ask: RegExp; marker: string }> = [
  { ask: /stoksuz|tükenen|tükenmiş|stok(ta)? yok|stoğu biten/, marker: 'stoksuz' },
  { ask: /kritik/, marker: 'kritik stok' },
  { ask: /en çok sat|çok satan|satan/, marker: 'en çok satan' },
  { ask: /maliyet/, marker: 'maliyeti' },
  { ask: /toplam|kaç (ürün|varyant)/, marker: 'toplam' },
];

/**
 * Deterministic zero-external-call provider (`AI_PROVIDER=rule`).
 * Preserves AIU-01/03 rule-engine-v1 copy generation and performs real pixel
 * color/background analysis via sharp for AIU-02 image attribute extraction.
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

    const visual = input.imageBytes
      ? await analyzeImagePixels(input.imageBytes)
      : null;

    // Image resolution factor penalizes small thumbnails (< 400px).
    const minDim = Math.min(input.width, input.height);
    const resolutionFactor = minDim >= 600 ? 1 : minDim >= 400 ? 0.92 : 0.72;

    const textColorMatches = findDictionaryMatches(corpus, COLOR_DICTIONARY);
    let color: { value: string | null; confidence: number };
    if (visual) {
      if (
        textColorMatches.length === 1 &&
        textColorMatches[0] === visual.dominantColor
      ) {
        // Pixel color and product text agree -> highest confidence
        color = {
          value: visual.dominantColor,
          confidence: roundConfidence(
            (0.84 + 0.1 * visual.dominanceRatio) * resolutionFactor,
          ),
        };
      } else if (textColorMatches.length > 1) {
        // Ambiguous multiple colors in hints/text -> flag lowConfidence
        color = {
          value: visual.dominantColor,
          confidence: roundConfidence(0.58 * resolutionFactor),
        };
      } else if (textColorMatches.length === 0) {
        // Pure visual pixel extraction (works even without text hints!)
        const visualBase = 0.52 + 0.34 * visual.dominanceRatio;
        color = {
          value: visual.dominantColor,
          confidence: roundConfidence(visualBase * resolutionFactor),
        };
      } else {
        // Visual pixel color disagrees with single text color -> lower confidence for review
        color = {
          value: visual.dominantColor,
          confidence: roundConfidence(0.62 * resolutionFactor),
        };
      }
    } else if (textColorMatches.length === 1) {
      color = {
        value: textColorMatches[0],
        confidence: roundConfidence(0.82 * resolutionFactor),
      };
    } else if (textColorMatches.length > 1) {
      color = {
        value: textColorMatches[0],
        confidence: roundConfidence(0.56 * resolutionFactor),
      };
    } else {
      color = { value: null, confidence: roundConfidence(0.2 * resolutionFactor) };
    }

    // White on a bright background may be the background itself: without the
    // text saying so, it always needs a human look.
    if (
      visual?.brightBackground &&
      color.value === 'Beyaz' &&
      !textColorMatches.includes('Beyaz')
    ) {
      color.confidence = Math.min(color.confidence, 0.55);
    }
    // A mostly white center: the counted color may be only a shadow or a logo on a
    // white product, so without the text naming it, it needs a human look too (R-38).
    if (
      visual?.brightBackground &&
      visual.foregroundRatio < MIN_FOREGROUND_RATIO &&
      color.value !== null &&
      !textColorMatches.includes(color.value)
    ) {
      color.confidence = Math.min(color.confidence, 0.55);
    }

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

    // Match against caller-supplied categories using strict word boundaries (never substring!)
    const normalizedCorpus = normalizeTr(corpus);
    let matchedCat: { id: string; name: string; score: number } | null = null;
    for (const cat of input.availableCategories) {
      const catNorm = normalizeTr(cat.name);
      if (!catNorm) continue;
      if (hasWordMatch(normalizedCorpus, catNorm)) {
        const score = roundConfidence(0.88 * resolutionFactor);
        if (!matchedCat || score > matchedCat.score) {
          matchedCat = { id: cat.id, name: cat.name, score };
        }
        continue;
      }
      const catTokens = catNorm.split(/\s+/).filter((t) => t.length >= 3);
      const tokenHits = catTokens.filter((t) =>
        hasWordMatch(normalizedCorpus, t),
      );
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
    const aspectRatio = input.height > 0 ? input.width / input.height : 1;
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
    if (visual) {
      extraAttributes.push({
        name: 'Arka Plan',
        value: visual.brightBackground ? 'Açık / Beyaz Fon' : 'Doğal / Renkli Fon',
        confidence: 0.85,
      });
    }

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

  /** AIE-02: keyword match over the facts; no match gives the standard "not in my data" answer. */
  answerQuestion(input: SanitizedQuestionInput): Promise<ProviderAnswerOutput> {
    const q = input.question.toLocaleLowerCase('tr');
    const markers = QUESTION_TOPICS.filter((t) => t.ask.test(q)).map(
      (t) => t.marker,
    );
    const picked = input.facts.filter((f) => {
      const lower = f.toLocaleLowerCase('tr');
      return markers.some((m) => lower.includes(m));
    });
    return Promise.resolve({
      answer: joinWithin(picked, RULE_ANSWER_MAX) || NO_INFO_ANSWER,
      usage: {
        provider: this.code,
        model: 'rule-qa-v1',
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostKurus: 0,
      },
    });
  }

  /**
   * IMG-03: rule-based white background. Works only when the picture has a flat,
   * uniform backdrop reachable from its edges; anything else needs a real provider.
   * Pure image maths: no network call, no cost.
   */
  async cleanBackground(
    input: SanitizedBackgroundInput,
  ): Promise<ProviderBackgroundOutput> {
    const free = {
      provider: this.code,
      model: 'rule-background-v1',
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostKurus: 0,
    };
    const needs = (reason: string): ProviderBackgroundOutput => ({
      status: 'needs-provider',
      reason,
      usage: free,
    });
    const MAX_SIDE = 2000;
    const TOLERANCE = 28;
    const EDGE_SHARE = 0.85;

    let raw: { data: Buffer; info: { width: number; height: number } };
    try {
      raw = await sharp(input.imageBytes)
        .rotate()
        .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    } catch {
      return needs('Görsel okunamadı; AI sağlayıcısı gerekir');
    }
    const { data, info } = raw;
    const { width: w, height: h } = info;
    if (w < 8 || h < 8) return needs('Görsel çok küçük');
    const px = (x: number, y: number) => (y * w + x) * 3;
    const near = (i: number, r: number, g: number, b: number) =>
      Math.abs(data[i] - r) <= TOLERANCE &&
      Math.abs(data[i + 1] - g) <= TOLERANCE &&
      Math.abs(data[i + 2] - b) <= TOLERANCE;

    // Backdrop colour: the most common coarse colour on the border.
    const votes = new Map<number, { n: number; r: number; g: number; b: number }>();
    const border: number[] = [];
    for (let x = 0; x < w; x++) border.push(px(x, 0), px(x, h - 1));
    for (let y = 1; y < h - 1; y++) border.push(px(0, y), px(w - 1, y));
    for (const i of border) {
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const v = votes.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      v.n++;
      v.r += data[i];
      v.g += data[i + 1];
      v.b += data[i + 2];
      votes.set(key, v);
    }
    const top = [...votes.values()].sort((a, b) => b.n - a.n)[0];
    const bg = { r: top.r / top.n, g: top.g / top.n, b: top.b / top.n };
    const onBorder = border.filter((i) => near(i, bg.r, bg.g, bg.b)).length;
    if (onBorder / border.length < EDGE_SHARE) {
      return needs('Arka plan düz değil; AI sağlayıcısı gerekir');
    }

    // Flood fill from the border: only backdrop connected to the edge is removed.
    const mask = new Uint8Array(w * h);
    const stack: number[] = [];
    const seed = (x: number, y: number) => {
      const k = y * w + x;
      if (!mask[k] && near(k * 3, bg.r, bg.g, bg.b)) {
        mask[k] = 1;
        stack.push(k);
      }
    };
    for (let x = 0; x < w; x++) {
      seed(x, 0);
      seed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      seed(0, y);
      seed(w - 1, y);
    }
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % w;
      const y = (k - x) / w;
      if (x > 0) seed(x - 1, y);
      if (x < w - 1) seed(x + 1, y);
      if (y > 0) seed(x, y - 1);
      if (y < h - 1) seed(x, y + 1);
    }
    let removed = 0;
    for (let k = 0; k < mask.length; k++) removed += mask[k];
    if (removed / mask.length < 0.05) {
      return needs('Çıkarılacak düz arka plan bulunamadı');
    }
    if (removed / mask.length > 0.97) {
      return needs('Ürün ayırt edilemedi; AI sağlayıcısı gerekir');
    }

    // Alpha: 0 on backdrop, softened on the 1px rim next to the product.
    const alpha = Buffer.alloc(w * h, 255);
    for (let k = 0; k < mask.length; k++) if (mask[k]) alpha[k] = 0;
    const soft = await sharp(alpha, { raw: { width: w, height: h, channels: 1 } })
      .blur(0.8)
      .extractChannel(0)
      .raw()
      .toBuffer();
    const rgba = Buffer.alloc(w * h * 4);
    for (let k = 0; k < w * h; k++) {
      rgba[k * 4] = data[k * 3];
      rgba[k * 4 + 1] = data[k * 3 + 1];
      rgba[k * 4 + 2] = data[k * 3 + 2];
      rgba[k * 4 + 3] = mask[k] ? 0 : soft[k];
    }
    const image = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90 })
      .toBuffer();
    return {
      status: 'ready',
      image,
      contentType: 'image/jpeg',
      width: w,
      height: h,
      usage: free,
    };
  }
}
