/**
 * e-Fatura motoru: gönderim durum makinesi (docs/E_INVOICE_ENGINE.md §3).
 * FaturaKes `lib/issuance.js` (SHA-256 fdf965eb5f57) saf kısmının TypeScript uyarlaması.
 *
 * Kurallar:
 * - Kesilmiş ya da gönderimde olan fatura yeniden gönderilemez.
 * - Sonucu belirsiz gönderim (ağ hatası, zaman aşımı, 5xx) `unknown` olur; kullanıcı
 *   entegratör portalında kontrol edip `resolve` ile kapatana kadar yeniden gönderilemez.
 * - Kesin ret (4xx veya hazırlık aşaması hatası) `failed` olur; düzeltilip yeniden denenebilir.
 *
 * Aktarılmayan: bellek içi kilit (`_locks`) ve `protectMany`. Bu fonksiyonlar karşılıklı dışlama
 * SAĞLAMAZ: EFT-02 servisi `beginIssue` sonucunu atomik koşullu UPDATE ile yazmalıdır
 * (`WHERE issue_state NOT IN ('sending','unknown','sent')` + `(tenant_id, order_id)` tekil kısıtı);
 * bu, EFT-02 için engelleyici gereksinimdir. Fonksiyonlar girdiyi değiştirmez, yeni durum döner.
 */

export type IssueState = 'sending' | 'sent' | 'test' | 'failed' | 'unknown';

export interface IssueInfo {
  state: IssueState;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  resolvedAt?: string;
  resolvedBy?: 'user';
  error?: string;
}

export interface IssuableInvoice {
  /** Yerel kayıt durumu: taslak ya da kesildi. */
  status: 'draft' | 'sent';
  issue?: IssueInfo | null;
  cancelledAt?: string | null;
  /** GİB portalında taslak oluşturuldu (imza bekliyor). */
  gibUuid?: string | null;
  gibSignedAt?: string | null;
}

export type DisplayStatus = 'draft' | 'awaiting' | 'sending' | 'unknown' | 'sent' | 'failed' | 'cancelled';

/** Durum kuralı ihlali; `status` HTTP kodu olarak servis katmanında kullanılır. */
export class IssuanceRuleError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
    this.name = 'IssuanceRuleError';
  }
}

export interface ProviderError {
  message?: string;
  /** Entegratörün döndürdüğü HTTP kodu. */
  httpStatus?: number;
  /** `prepare`: giriş/mükellef sorgusu aşaması; fatura gönderilmedi. */
  phase?: 'prepare' | 'send';
}

const nowIso = (now?: Date): string => (now ?? new Date()).toISOString();

/** Gönderime başlamadan önce kontrol; `sending` durumunu döner. */
export function beginIssue(invoice: IssuableInvoice, now?: Date): IssueInfo {
  if (invoice.status === 'sent') throw new IssuanceRuleError(409, 'Fatura zaten kesilmiş.');
  if (invoice.cancelledAt) throw new IssuanceRuleError(409, 'İptal edilmiş fatura gönderilemez.');
  if (invoice.issue?.state === 'sending') {
    throw new IssuanceRuleError(409, 'Bu fatura şu anda gönderiliyor. Sonucu bekle.');
  }
  if (invoice.issue?.state === 'unknown') {
    throw new IssuanceRuleError(
      409,
      'Önceki gönderimin sonucu belirsiz. Çift fatura oluşmaması için önce sağlayıcı portalında kontrol et, sonra faturada "Sonucu işaretle" ile bildir.',
    );
  }
  return { state: 'sending', startedAt: nowIso(now), attempts: (invoice.issue?.attempts ?? 0) + 1 };
}

/** Hata kesin ret mi (yeniden denenebilir), yoksa sonucu bilinmeyen kopukluk mu? */
export function isDefiniteRejection(err: ProviderError | null | undefined): boolean {
  if (err?.phase === 'prepare') return true;
  const h = Number(err?.httpStatus);
  // 408 (zaman aşımı) ve 425 (çok erken) sonucu belirsizdir: belge oluşmuş olabilir.
  return h >= 400 && h < 500 && h !== 408 && h !== 425;
}

function assertSending(issue: IssueInfo): void {
  if (issue.state !== 'sending') {
    throw new IssuanceRuleError(409, `Gönderim sonucu yalnız "sending" durumundaki faturaya yazılır (şu an: ${issue.state}).`);
  }
}

export function succeedIssue(issue: IssueInfo, mode: 'live' | 'test' = 'live', now?: Date): IssueInfo {
  assertSending(issue);
  return { ...issue, state: mode === 'test' ? 'test' : 'sent', finishedAt: nowIso(now), error: '' };
}

export function failIssue(issue: IssueInfo, err: ProviderError, now?: Date): IssueInfo {
  assertSending(issue);
  return {
    ...issue,
    state: isDefiniteRejection(err) ? 'failed' : 'unknown',
    finishedAt: nowIso(now),
    error: String(err?.message || 'Bilinmeyen hata').slice(0, 500),
  };
}

export interface ResolveResult {
  issue: IssueInfo;
  markSent: boolean;
  providerInvoiceNo?: string;
}

/** Kullanıcı portalda kontrol ettikten sonra belirsiz sonucu kapatır. */
export function resolveIssue(
  invoice: IssuableInvoice,
  input: { result?: string; providerInvoiceNo?: string },
  now?: Date,
): ResolveResult {
  const issue = invoice.issue;
  if (issue?.state !== 'unknown') {
    throw new IssuanceRuleError(409, 'Bu faturada sonucu belirsiz bir gönderim yok.');
  }
  if (input.result === 'sent') {
    return {
      issue: { ...issue, state: 'sent', resolvedAt: nowIso(now), resolvedBy: 'user' },
      markSent: true,
      providerInvoiceNo: String(input.providerInvoiceNo ?? '').trim(),
    };
  }
  if (input.result === 'not_sent') {
    return {
      issue: {
        ...issue,
        state: 'failed',
        resolvedAt: nowIso(now),
        resolvedBy: 'user',
        error: 'Portalda bulunamadı; yeniden gönderilebilir.',
      },
      markSent: false,
    };
  }
  throw new IssuanceRuleError(400, 'Geçersiz sonuç. "sent" veya "not_sent" olmalı.');
}

/**
 * Süreç yarıda kesildiyse (`sending` kaldıysa) sonuç belirsiz kabul edilir. Birden çok örnek
 * çalışabileceği için yalnız `startedAt` üzerinden `minAgeMs` geçmiş kayıtlar işaretlenir
 * (başka örneğin süren gönderimine dokunulmaz).
 */
export function recoverInterrupted(
  issue: IssueInfo | null | undefined,
  now: Date = new Date(),
  minAgeMs = 10 * 60_000,
): IssueInfo | null {
  if (issue?.state !== 'sending') return null;
  const started = issue.startedAt ? Date.parse(issue.startedAt) : NaN;
  if (Number.isFinite(started) && now.getTime() - started < minAgeMs) return null;
  return { ...issue, state: 'unknown', error: 'Gönderim sırasında süreç kesildi; sonuç bilinmiyor.' };
}

/** Arayüzde gösterilecek tek durum. */
export function displayStatus(invoice: IssuableInvoice): DisplayStatus {
  if (invoice.cancelledAt) return 'cancelled';
  if (invoice.status === 'sent') return 'sent';
  const s = invoice.issue?.state;
  if (s === 'sending' || s === 'unknown' || s === 'failed') return s;
  if (invoice.gibUuid && !invoice.gibSignedAt) return 'awaiting';
  return 'draft';
}

/** Entegratörde belgesi olan fatura yerelde değiştirilemez. */
export function assertMutable(invoice: IssuableInvoice): void {
  const s = invoice.issue?.state;
  if (
    invoice.status === 'sent' ||
    invoice.cancelledAt ||
    invoice.gibUuid ||
    invoice.gibSignedAt ||
    s === 'sending' ||
    s === 'unknown' ||
    s === 'sent' ||
    (s as string) === 'awaiting'
  ) {
    throw new IssuanceRuleError(409, 'Bu fatura koruma altında. Sağlayıcı portalındaki durumunu kontrol edin.');
  }
}
