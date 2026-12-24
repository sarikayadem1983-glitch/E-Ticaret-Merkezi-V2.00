import type { PrismaTx } from '../database/prisma.types.js';
import type { ClaimInput, ClaimResult } from './external-refs.repository.js';

export type SyncStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export const SYNC_STATUSES: readonly SyncStatus[] = [
  'queued',
  'running',
  'succeeded',
  'failed',
];

/** Counters a handler reports; shown in the sync log. */
export interface SyncStats {
  processed: number;
  created: number;
  updated: number;
  unchanged: number;
  stale: number;
  skipped: number;
  /** Product import: images downloaded and attached to new draft products. */
  imagesAdded?: number;
  /** Product import: images that could not be downloaded or stored (warning, run continues). */
  imagesFailed?: number;
  /** INT-TY-02a: channel prices created or changed locally. */
  pricesSet?: number;
  /** INT-TY-02a: variants whose stock was seeded once from the channel. */
  stockSeeded?: number;
  /** INT-TY-02a: variants that already had local stock history (kept, not overwritten). */
  stockKept?: number;
  /** INT-TY-01b-2: products not sent because data is missing. */
  incomplete?: number;
  /** INT-TY-01b-2: products not sent because their barcodes were sent recently. */
  recentlySent?: number;
  /** INT-TY-02b: items written to the channel in one batch request. */
  pushSent?: number;
  /** INT-TY-02b: items the channel confirmed / rejected in the batch result. */
  pushSucceeded?: number;
  pushFailed?: number;
  /** INT-TY-02b: sent, but the batch result did not finish while polling. */
  pushPending?: number;
  /** INT-TY-02b: not sent, local price implausible against Trendyol's (≤ 0 or > 2× off). */
  priceGuard?: number;
  /** INT-TY-01b: not sent, name or description above Trendyol's limit. */
  tooLong?: number;
  /** INT-HB-03: orders skipped because their status is unknown or the lines disagree. */
  statusUnknown?: number;
  /** INT-TY-03: local orders moved to the channel's newer status. */
  statusChanged?: number;
  /** INT-TY-03: status change refused (invalid transition, stock shortage); retried next run. */
  statusRefused?: number;
  /** INT-TY-03: new pre-shipping orders that could not be reserved (no warehouse, shortage). */
  unreserved?: number;
  /** INT-TY-03: lines of new orders not matched to a local variant. */
  linesUnmatched?: number;
  /** Lines of already imported closed orders linked to a variant that was created later. */
  linesLinked?: number;
  /** INT-TY-03b: accepted claim items put back into stock (+1 return movement each). */
  returnsRestocked?: number;
  /** INT-TY-03b: accepted claim items recorded without a movement (line never consumed stock). */
  returnsNotStocked?: number;
  /** INT-TY-03b: claim items not accepted yet (Created, WaitingInAction, Rejected, ...); retried. */
  returnsPending?: number;
  /** INT-TY-03b: accepted claim items whose order is not imported yet; retried next run. */
  returnsOrderMissing?: number;
  /** INT-TY-03b: accepted claim items refused (more returned than shipped); retried next run. */
  returnsRejected?: number;
}

export const emptyStats = (): SyncStats => ({
  processed: 0,
  created: 0,
  updated: 0,
  unchanged: 0,
  stale: 0,
  skipped: 0,
});

/** What a handler gets for one run. Credentials live only in memory for the run. */
export interface SyncContext {
  tenantId: string;
  companyId: string;
  channelAccountId: string;
  channel: string;
  syncJobId: string;
  /** 1 for the first run of this queue job, 2 for its first retry, ... */
  attempt: number;
  /** Decrypted credentials. Never log, store or return them. */
  credentials: Readonly<Record<string, string>>;
  /** True only when SYNC_LIVE_CALLS=true; adapters must not call a marketplace otherwise. */
  liveCallsAllowed: boolean;
  stats: SyncStats;
  /**
   * Takes request budget from the account's shared bucket before each
   * marketplace call. Short waits (up to MAX_RATE_WAIT_IN_PROCESS_MS in total)
   * sleep in process; longer ones defer the job (no attempt used). Call it
   * OUTSIDE a database transaction: a wait can outlast Prisma's 5 s timeout.
   * After a lock loss BullMQ may run the job elsewhere while this handler is
   * still going (at-least-once); refs keep records unique, but avoid long sleeps.
   */
  takeRate(tokens?: number): Promise<void>;
  /** ExternalRefsRepository.claim plus stats bookkeeping. Pass `tx` to import atomically. */
  claim(
    input: Omit<ClaimInput, 'channelAccountId' | 'syncJobId'>,
    tx?: PrismaTx,
  ): Promise<ClaimResult>;
  linkLocal(refId: string, localId: string, tx?: PrismaTx): Promise<void>;
}

export type SyncHandler<P> = (payload: P, ctx: SyncContext) => Promise<void>;

export interface SyncKindOptions<P> {
  /** Total runs per queue job, first included. Default 5. */
  attempts?: number;
  backoffMs?: number;
  /** Validates sync_jobs.payload; throwing fails the job as SYNC_INVALID_PAYLOAD. */
  parse: (raw: unknown) => P;
  /** The handler calls the real marketplace API: refused unless SYNC_LIVE_CALLS=true. */
  usesLiveApi: boolean;
  /**
   * The handler must never run twice for one job (it creates records on the
   * marketplace): a stalled redelivery fails the job instead of calling it
   * again, and the job cannot be retried (start a new one, which re-checks the
   * caller's permissions).
   */
  once?: boolean;
}

/** Only the row id travels through Redis; payload and credentials stay in Postgres. */
export interface SyncQueuePayload {
  syncJobId: string;
}

/** A job deferred for rate limits more often than this fails as CHANNEL_RATE_LIMITED. */
export const MAX_RATE_LIMIT_DEFERRALS = 20;
/** Upper bound for sync_jobs.payload (JSON text length). */
export const MAX_PAYLOAD_CHARS = 16_384;
/** takeRate waits in process up to this long in total; a longer wait defers the job. */
export const MAX_RATE_WAIT_IN_PROCESS_MS = 10_000;

/** Turkish messages for stored error codes. Unknown codes get a generic text. */
export const SYNC_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  CHANNEL_AUTH_FAILED:
    'Pazaryeri kimlik bilgilerini reddetti. Kanal hesabındaki API bilgilerini kontrol edin.',
  CHANNEL_FORBIDDEN:
    'Pazaryeri bu işlem için yetki vermedi (IP izni veya hesap yetkisi gerekebilir).',
  CHANNEL_RATE_LIMITED:
    'Pazaryeri istek sınırına takıldı; iş daha sonra tekrar denenebilir.',
  CHANNEL_TIMEOUT: 'Pazaryeri zamanında yanıt vermedi.',
  CHANNEL_BAD_RESPONSE: 'Pazaryerinden beklenmeyen bir yanıt geldi.',
  CHANNEL_PAGE_LIMIT: 'Kayıt sayısı tek işte alınabilecek sınırı aştı.',
  CHANNEL_ACCOUNT_INACTIVE: 'Kanal hesabı pasif veya silinmiş.',
  CHANNEL_PORTAL_CLOSED: 'Bu pazaryeri portalı hesabınızda kapalı.',
  SYNC_LIVE_CALLS_DISABLED:
    'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS). Resmî limit doğrulanınca açılır.',
  SYNC_INVALID_PAYLOAD: 'İş verisi geçersiz.',
  SYNC_OUTCOME_UNKNOWN:
    'İş yarıda kaldı; pazaryerine gönderim yapılmış olabilir. Satıcı panelinden kontrol edin.',
  SYNC_PUBLIC_IMAGES_NOT_CONFIGURED:
    'Ürün görselleri için kalıcı HTTPS adresi ayarlanmamış (alan adı gerekli).',
  SYNC_QUEUE_UNAVAILABLE: 'İş kuyruğa alınamadı; tekrar deneyin.',
  SYNC_RATE_LIMIT_UNAVAILABLE: 'Hız sınırı deposuna ulaşılamadı.',
  SYNC_UNKNOWN_KIND: 'Bu iş türü bu sürümde tanımlı değil.',
  SYNC_JOB_ABANDONED:
    'İş kuyrukta yarıda kaldı (süreç durdu veya tekrar hakkı bitti); yeniden deneyebilirsiniz.',
  SYNC_CREDENTIALS_UNAVAILABLE: 'Kanal kimlik bilgisi şu an çözülemedi.',
};

export function syncErrorMessage(code: string | null): string | null {
  if (code === null) return null;
  if (SYNC_ERROR_MESSAGES[code]) return SYNC_ERROR_MESSAGES[code];
  if (code.startsWith('CHANNEL_HTTP_') || code.startsWith('NETWORK_')) {
    return 'Pazaryerine geçici olarak ulaşılamadı.';
  }
  if (code.startsWith('CHANNEL_REJECTED_')) {
    return 'Pazaryeri isteği reddetti; veriyi kontrol edin.';
  }
  return 'Senkron işi başarısız oldu.';
}
