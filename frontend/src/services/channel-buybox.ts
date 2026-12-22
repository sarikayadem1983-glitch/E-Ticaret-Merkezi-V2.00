/**
 * Buybox Takibi: gerçek API (`/api/v1/channel-buybox`) istemcisi.
 * Pazaryerinden salt okuma ile çekilen Buybox durumlarını listeler; fiyat otomatik değiştirilmez.
 */
import { bff } from '@/lib/api';

export const CHANNEL_BUYBOX_STATUSES = ['WON', 'LOST', 'UNKNOWN'] as const;

export type ChannelBuyboxStatus = (typeof CHANNEL_BUYBOX_STATUSES)[number];

export interface ChannelBuyboxRow {
  id: string;
  channel: string;
  companyId: string;
  variantId: string;
  sku: string;
  productName: string;
  barcode: string;
  status: ChannelBuyboxStatus;
  order: number | null;
  buyboxPrice: string | null;
  secondPrice: string | null;
  thirdPrice: string | null;
  hasMultipleSeller: boolean | null;
  ourPrice: string | null;
  checkedAt: string;
}

export interface ChannelBuyboxMeta {
  page: number;
  per_page: number;
  total: number;
  won: number;
  lost: number;
  unknown: number;
  lastCheckedAt: string | null;
}

export interface ChannelBuyboxPage {
  data: ChannelBuyboxRow[];
  meta: ChannelBuyboxMeta;
}

export interface ChannelBuyboxQuery {
  status?: ChannelBuyboxStatus;
  page?: number;
  perPage?: number;
  companyId?: string;
}

export const CHANNEL_BUYBOX_KEY = ['channel-buybox'] as const;

export const BUYBOX_STATUS_LABEL: Record<ChannelBuyboxStatus, string> = {
  WON: 'Kazanan',
  LOST: 'Kaybedildi',
  UNKNOWN: 'Bilinmiyor',
};

/** Sorgu parametrelerini backend biçimine çevirir. */
export function buildChannelBuyboxPath(query: ChannelBuyboxQuery = {}): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.perPage !== undefined) params.set('per_page', String(query.perPage));
  if (query.companyId) params.set('company_id', query.companyId);
  const qs = params.toString();
  return qs ? `channel-buybox?${qs}` : 'channel-buybox';
}

export const fetchChannelBuybox = (query: ChannelBuyboxQuery = {}) =>
  bff<ChannelBuyboxPage>(buildChannelBuyboxPath(query));

/** Trendyol Buybox durumunu bağlı varyantlar için arka planda okur (salt okuma; fiyat yazmaz). */
export const pullTrendyolBuybox = (companyId: string, accountId: string) =>
  bff<{ data: { syncJobId: string; duplicate: boolean } }>(
    `companies/${companyId}/channel-accounts/${accountId}/trendyol/buybox-pull`,
    { method: 'POST' },
  );

const DECIMAL_AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

function toKurus(amount: string): number | null {
  const trimmed = amount.trim();
  if (!DECIMAL_AMOUNT.test(trimmed)) return null;
  const [intPart, fracPart = ''] = trimmed.split('.');
  return Number(intPart) * 100 + Number((fracPart + '00').slice(0, 2));
}

export interface PriceDiff {
  sign: '+' | '-' | '';
  /** Mutlak fark, iki ondalıklı nokta ayırıcılı metin ("15.00"). */
  amount: string;
  /** İşaretli kuruş farkı (`ourPrice - buyboxPrice`). */
  kurus: number;
}

/**
 * Bizim fiyat ile Buybox fiyatı arasındaki kesin farkı (`ourPrice - buyboxPrice`)
 * kuruş tam sayı hesabıyla döner; biri eksik veya geçersizse null.
 */
export function priceDiff(
  ourPrice: string | null,
  buyboxPrice: string | null,
): PriceDiff | null {
  if (ourPrice === null || buyboxPrice === null) return null;
  const our = toKurus(ourPrice);
  const bb = toKurus(buyboxPrice);
  if (our === null || bb === null) return null;
  const diff = our - bb;
  const abs = Math.abs(diff);
  const intPart = Math.floor(abs / 100).toString();
  const fracPart = String(abs % 100).padStart(2, '0');
  return {
    sign: diff > 0 ? '+' : diff < 0 ? '-' : '',
    amount: `${intPart}.${fracPart}`,
    kurus: diff,
  };
}

/** Toplam sayfa sayısını hesaplar (en az 1). */
export function totalPages(total: number, perPage: number): number {
  if (total <= 0 || perPage <= 0) return 1;
  return Math.ceil(total / perPage);
}
