export type PaidPlanCode = 'starter' | 'pro' | 'business';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled';
export type PaymentProviderCode = 'none' | 'mock' | 'iyzico';

export interface PaidPlanOffer {
  code: PaidPlanCode;
  name: string;
  priceKurus: number;
  summary: string;
  highlights: readonly string[];
  recommended?: boolean;
}

/**
 * Paid subscription plan catalog for the self-service checkout UI.
 * Prices are integer kuruş (TRY) and mirror backend `PAID_PLAN_PRICES_KURUS`.
 */
export const PAID_PLAN_OFFERS: readonly PaidPlanOffer[] = [
  {
    code: 'starter',
    name: 'Başlangıç',
    priceKurus: 49_900,
    summary: 'Büyüyen mağazalar için temel çoklu operasyon paketi.',
    highlights: ['2 firma, 2 pazaryeri hesabı', '1.000 ürün, 3 kullanıcı', '30 günlük dönem'],
  },
  {
    code: 'pro',
    name: 'Pro',
    priceKurus: 99_900,
    summary: 'Çoklu pazaryeri, e-Fatura ve kârlılık yönetimi.',
    highlights: ['5 firma, 5 pazaryeri hesabı', '10.000 ürün, 10 kullanıcı', 'Öncelikli senkron'],
    recommended: true,
  },
  {
    code: 'business',
    name: 'İşletme',
    priceKurus: 249_900,
    summary: 'Yüksek hacimli ve çok şirketli ekipler için sınırsız güç.',
    highlights: ['Sınırsız firma ve ürün', 'Sınırsız kullanıcı', 'Tam kapsamlı kurumsal destek'],
  },
];

/** Formats integer kuruş into Turkish Lira string without floating-point drift. */
export function formatKurusTry(amountKurus: number): string {
  if (!Number.isSafeInteger(amountKurus) || amountKurus < 0) return '0,00 ₺';
  const lira = Math.floor(amountKurus / 100);
  const kurus = amountKurus % 100;
  const formattedLira = lira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formattedLira},${String(kurus).padStart(2, '0')} ₺`;
}

export const SUBSCRIPTION_STATUS_META: Readonly<
  Record<SubscriptionStatus, { label: string; tone: 'ok' | 'warn' | 'danger' | 'muted' }>
> = {
  active: { label: 'Aktif', tone: 'ok' },
  trialing: { label: 'Deneme Süresi', tone: 'warn' },
  past_due: { label: 'Ödeme Bekliyor', tone: 'danger' },
  cancelled: { label: 'İptal Edildi', tone: 'muted' },
};

export const SESSION_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: 'Bekliyor',
  succeeded: 'Başarılı',
  failed: 'Başarısız',
  expired: 'Süresi Doldu',
};

/**
 * Defense-in-depth client redirect allowlist:
 * only navigates to verified HTTPS iyzico hosted checkout hosts (or `mock-pay.local` for mock).
 */
export function isSafeCheckoutRedirectUrl(
  rawUrl: string,
  provider: PaymentProviderCode,
): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) {
    return false;
  }
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username !== '' || u.password !== '' || u.port !== '') return false;
    const host = u.hostname.toLowerCase();
    if (provider === 'iyzico') {
      return (
        host === 'iyzipay.com' ||
        host.endsWith('.iyzipay.com') ||
        host === 'iyzico.com' ||
        host.endsWith('.iyzico.com')
      );
    }
    if (provider === 'mock') {
      return host === 'mock-pay.local';
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds an HTTPS returnUrl for the hosted checkout callback.
 * In production/staging uses the current HTTPS origin; on local HTTP dev falls back to
 * `https://pazarvision.com.tr/plan?checkout=return` so backend HTTPS validation passes.
 */
export function buildCheckoutReturnUrl(currentOrigin: string): string {
  try {
    const u = new URL(currentOrigin);
    if (u.protocol === 'https:') {
      return `${u.origin}/plan?checkout=return`;
    }
  } catch {
    // fall through to safe HTTPS default
  }
  return 'https://pazarvision.com.tr/plan?checkout=return';
}

/** Generates a URL-safe idempotency key matching backend `^[A-Za-z0-9_-]{8,100}$`. */
export function generateCheckoutIdempotencyKey(planCode: PaidPlanCode): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.floor(Math.random() * 1e9)}`;
  return `chk_${planCode}_${rand}`.slice(0, 64);
}

const IDEMPOTENCY_STORAGE_PREFIX = 'tm_checkout_idem_';
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;
export const CHECKOUT_IDEMPOTENCY_TTL_MS = 20 * 60 * 1000;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultSessionStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Reuses a persisted idempotency key per plan for up to 20 minutes across retries
 * and page reloads so network failures or double-clicks never open a second charge session.
 */
export function getOrCreateCheckoutIdempotencyKey(
  planCode: PaidPlanCode,
  storage: StorageLike | null = defaultSessionStorage(),
  now = Date.now(),
): string {
  const storageKey = `${IDEMPOTENCY_STORAGE_PREFIX}${planCode}`;
  if (storage) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { key?: unknown; createdAt?: unknown };
        if (
          typeof parsed.key === 'string' &&
          IDEMPOTENCY_KEY_RE.test(parsed.key) &&
          typeof parsed.createdAt === 'number' &&
          now - parsed.createdAt >= 0 &&
          now - parsed.createdAt < CHECKOUT_IDEMPOTENCY_TTL_MS
        ) {
          return parsed.key;
        }
      }
    } catch {
      // Ignore corrupt storage entry and mint a fresh key.
    }
  }

  const key = generateCheckoutIdempotencyKey(planCode);
  if (storage) {
    try {
      storage.setItem(storageKey, JSON.stringify({ key, createdAt: now }));
    } catch {
      // Storage quota or private browsing restriction — fall back to in-memory key.
    }
  }
  return key;
}

/** Clears cached idempotency key(s) on checkout return or after a terminal session status. */
export function clearCheckoutIdempotencyKey(
  planCode?: PaidPlanCode,
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  if (!storage) return;
  const targets: PaidPlanCode[] = planCode ? [planCode] : ['starter', 'pro', 'business'];
  for (const code of targets) {
    try {
      storage.removeItem(`${IDEMPOTENCY_STORAGE_PREFIX}${code}`);
    } catch {
      // Ignore storage errors on cleanup.
    }
  }
}
