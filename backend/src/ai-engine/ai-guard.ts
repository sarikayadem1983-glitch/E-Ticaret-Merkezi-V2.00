import { ForbiddenException } from '@nestjs/common';

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)/gi,
  /forget\s+(?:everything|all\s+instructions)/gi,
  /(?:^|\s)(?:system|assistant|developer)\s*:/gi,
  /<\|(?:im_start|im_end|system|user|assistant)\|>/gi,
  /###\s*(?:system|instruction|prompt)/gi,
  /you\s+are\s+now\s+(?:a|an)\s+/gi,
  /[öo]ncek[iİ]\s+(?:t[üu]m\s+)?tal[iİ]matlar[ıiIİ]\s+(?:unut|yok\s+say|g[öo]rmezden\s+gel)/gi,
  /s[iİ]stem\s+(?:prompt|mesaj)[ıiIİuü]n?[ıiIİuü]?\s+(?:g[öo]ster|yaz|payla[şs])/gi,
];

const PROHIBITED_MARKETPLACE_PATTERNS: RegExp[] = [
  // Tags first (also unclosed ones): the URL pass would eat their closing '>'.
  /<\/?[a-zA-Z!][^<>\n]*>?/g,
  /(?<![\p{L}\p{N}])(?:en\s+ucuz|[şŞ]ok\s+f[iİ]yat|bedava\s+kargo|whatsapp)(?![\p{L}\p{N}])/giu,
  /(?:https?:\/\/|www\.)[^\s<>"']+/gi,
  /(?<!\d)(?:\+?90[\s-]?)?\(?0?\s?\(?5\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g,
];

/**
 * Data Leakage Prevention (DLP) patterns: strips PII, credentials & internal
 * tenant storage paths before prompts leave or outputs return.
 */
const DLP_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  // Internal tenant object storage paths
  {
    pattern:
      /\btenants\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^\s"'`<>]*/gi,
    replacement: '[REDACTED_PATH]',
  },
  // Bearer / JWT / common API keys (OpenAI, Gemini, generic sk-*)
  {
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '[REDACTED_SECRET]',
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_SECRET]',
  },
  {
    pattern: /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g,
    replacement: '[REDACTED_SECRET]',
  },
  // Turkish IBAN (TR + 24 digits, optional spaces)
  {
    pattern: /\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi,
    replacement: '[REDACTED_IBAN]',
  },
  // Email addresses
  {
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  // Labeled Turkish National ID (TCKN) or Tax ID (VKN)
  {
    pattern:
      /\b(?:tckn|tc\s*kimlik(?:\s*no)?|vkn|vergi\s*(?:kimlik\s*)?no)\s*[:#-]?\s*\d{10,11}\b/gi,
    replacement: '[REDACTED_ID]',
  },
  // Credit card-like 13-19 digit grouped sequences (4-4-4-4 etc.)
  {
    pattern: /\b(?:\d{4}[\s-]){3}\d{3,4}\b/g,
    replacement: '[REDACTED_CARD]',
  },
];

const TENANT_KEY_RE =
  /\btenants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//gi;

export interface SanitizeResult {
  cleaned: string;
  injectionDetected: boolean;
  redactedCount: number;
}

/**
 * Redacts PII, internal tenant storage paths and secrets without altering normal product copy.
 */
export function redactSensitiveData(raw: string): {
  text: string;
  redactedCount: number;
} {
  let text = raw;
  let redactedCount = 0;

  for (const { pattern, replacement } of DLP_PATTERNS) {
    const matches = text.match(pattern);
    if (matches && matches.length > 0) {
      redactedCount += matches.length;
      text = text.replace(pattern, replacement);
    }
    pattern.lastIndex = 0;
  }

  return { text, redactedCount };
}

function stripProhibitedMarketplaceContent(raw: string): string {
  let text = raw;
  for (const pattern of PROHIBITED_MARKETPLACE_PATTERNS) {
    text = text.replace(pattern, ' ');
    pattern.lastIndex = 0;
  }
  return text;
}

/**
 * Strips control characters, prompt-injection directives, PII/secrets,
 * HTML tags, external URLs and marketplace-prohibited promotional phrases.
 */
export function sanitizeAiText(raw: string | null | undefined): SanitizeResult {
  if (!raw) return { cleaned: '', injectionDetected: false, redactedCount: 0 };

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

  const dlp = redactSensitiveData(text);
  text = stripProhibitedMarketplaceContent(dlp.text);

  const cleaned = text.replace(/\s+/g, ' ').trim();
  return { cleaned, injectionDetected, redactedCount: dlp.redactedCount };
}

/**
 * Scans LLM output to prevent secret/PII/internal-path leakage AND strips
 * HTML tags, external URLs, phone numbers and marketplace-prohibited phrases
 * while preserving paragraph newlines.
 */
export function sanitizeAiOutput(raw: string): {
  cleaned: string;
  redactedCount: number;
} {
  const withoutControls = Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0);
    if (ch === '\n') return '\n';
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('');

  const { text, redactedCount } = redactSensitiveData(withoutControls);
  const stripped = stripProhibitedMarketplaceContent(text);
  const cleaned = stripped
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleaned, redactedCount };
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

export interface TenantBoundaryPayload {
  tenantId?: string;
  storageKey?: string;
  texts?: Array<string | null | undefined>;
}

/**
 * Fail-closed cross-tenant guard for AIE-01:
 * Rejects any payload referencing a different tenantId or another tenant's
 * storage key (`tenants/<other-uuid>/...`).
 */
export function assertTenantPayloadIsolation(
  activeTenantId: string,
  payload: TenantBoundaryPayload,
): void {
  if (
    payload.tenantId !== undefined &&
    payload.tenantId.toLowerCase() !== activeTenantId.toLowerCase()
  ) {
    throw new ForbiddenException({
      code: 'CROSS_TENANT_DATA_REJECTED',
      message: 'AI isteği başka kiracıya ait kimlik içeremez',
    });
  }

  if (payload.storageKey !== undefined) {
    const key = payload.storageKey;
    const expectedPrefix = `tenants/${activeTenantId}/`;
    if (
      key.includes('..') ||
      key.includes('\\') ||
      !key.startsWith(expectedPrefix)
    ) {
      throw new ForbiddenException({
        code: 'CROSS_TENANT_DATA_REJECTED',
        message: 'AI isteği başka kiracıya ait dosya anahtarı içeremez',
      });
    }
  }

  if (payload.texts) {
    const activeLower = activeTenantId.toLowerCase();
    for (const value of payload.texts) {
      if (!value) continue;
      let match: RegExpExecArray | null;
      while ((match = TENANT_KEY_RE.exec(value)) !== null) {
        if (match[1].toLowerCase() !== activeLower) {
          TENANT_KEY_RE.lastIndex = 0;
          throw new ForbiddenException({
            code: 'CROSS_TENANT_DATA_REJECTED',
            message: 'AI isteği başka kiracıya ait veri referansı içeremez',
          });
        }
      }
      TENANT_KEY_RE.lastIndex = 0;
    }
  }
}
