/**
 * Müşteri Soru-Cevap: gerçek API (`/api/v1/channel-questions`) istemcisi.
 * Pazaryerinden salt okuma ile çekilen soruları listeler; yanıtlama bu uygulamadan yapılmaz.
 */
import { bff } from '@/lib/api';

export const CHANNEL_QUESTION_STATUSES = [
  'WAITING',
  'ANSWERED',
  'REPORTED',
  'REJECTED',
  'UNANSWERED',
] as const;

export type ChannelQuestionStatus = (typeof CHANNEL_QUESTION_STATUSES)[number];

export interface ChannelQuestion {
  id: string;
  channel: string;
  companyId: string;
  status: ChannelQuestionStatus;
  question: string;
  productName: string | null;
  productRef: string | null;
  productUrl: string | null;
  answer: string | null;
  askedAt: string;
  answeredAt: string | null;
}

export interface ChannelQuestionsMeta {
  page: number;
  per_page: number;
  total: number;
  waiting: number;
}

export interface ChannelQuestionsPage {
  data: ChannelQuestion[];
  meta: ChannelQuestionsMeta;
}

export interface ChannelQuestionsQuery {
  status?: ChannelQuestionStatus;
  page?: number;
  perPage?: number;
  companyId?: string;
}

export const CHANNEL_QUESTIONS_KEY = ['channel-questions'] as const;
export const WAITING_QUESTIONS_KEY = ['channel-questions', 'waiting-count'] as const;

export const QUESTION_STATUS_LABEL: Record<ChannelQuestionStatus, string> = {
  WAITING: 'Yanıt bekliyor',
  ANSWERED: 'Yanıtlandı',
  REPORTED: 'Bildirildi',
  REJECTED: 'Reddedildi',
  UNANSWERED: 'Yanıtsız',
};

/** Sorgu parametrelerini backend biçimine çevirir. */
export function buildChannelQuestionsPath(query: ChannelQuestionsQuery = {}): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.perPage !== undefined) params.set('per_page', String(query.perPage));
  if (query.companyId) params.set('company_id', query.companyId);
  const qs = params.toString();
  return qs ? `channel-questions?${qs}` : 'channel-questions';
}

export const fetchChannelQuestions = (query: ChannelQuestionsQuery = {}) =>
  bff<ChannelQuestionsPage>(buildChannelQuestionsPath(query));

/** Yalnız `meta.waiting` sayısını okumak için tek satırlık hafif istek. */
export const fetchWaitingQuestionCount = () =>
  fetchChannelQuestions({ page: 1, perPage: 1 }).then((r) => r.meta.waiting);

/** Trendyol müşteri sorularını arka planda çeker (salt okuma; 1–30 gün, varsayılan 14). */
export const pullTrendyolQuestions = (
  companyId: string,
  accountId: string,
  days?: number,
) =>
  bff<{ data: { syncJobId: string; duplicate: boolean } }>(
    `companies/${companyId}/channel-accounts/${accountId}/trendyol/questions-pull`,
    { method: 'POST', body: days === undefined ? {} : { days } },
  );

/**
 * Yalnız `https:` protokolünde ve `trendyol.com` veya `*.trendyol.com` ana
 * makinesindeki bağlantıları döner; aksi halde null.
 */
export function safeTrendyolUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'trendyol.com' && !host.endsWith('.trendyol.com')) return null;
    if (host.startsWith('.')) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Toplam sayfa sayısını hesaplar (en az 1). */
export function totalPages(total: number, perPage: number): number {
  if (total <= 0 || perPage <= 0) return 1;
  return Math.ceil(total / perPage);
}
