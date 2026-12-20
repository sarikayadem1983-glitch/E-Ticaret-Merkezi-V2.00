/**
 * AI Rakip Satış Takibi: gerçek API (`/api/v1/competitors`) istemcisi. Veriler elle girilir
 * (hiçbir pazaryerine bağlanılmaz); satış tahmini girilen stok düşüşlerinden hesaplanır.
 */
import { bff } from '@/lib/api';

export interface CompetitorMetrics {
  latestPrice: number | null;
  latestStock: number | null;
  lastCapturedAt: string | null;
  salesDaily: number;
  salesWeekly: number;
  salesMonthly: number;
  priceChangePct: number | null;
  stockMove: number | null;
  snapshotCount: number;
}

export interface Competitor {
  id: string;
  name: string;
  store: string;
  url: string | null;
  createdAt: string;
  metrics: CompetitorMetrics;
}

export const COMPETITORS_KEY = ['competitors'] as const;

export const fetchCompetitors = () =>
  bff<{ data: Competitor[] }>('competitors').then((r) => r.data);

export const createCompetitor = (body: {
  name: string;
  store: string;
  url?: string;
}) => bff<{ data: Competitor }>('competitors', { method: 'POST', body });

export const addSnapshot = (
  id: string,
  body: { price?: number; stockQty?: number },
) =>
  bff<{ data: Competitor }>(`competitors/${id}/snapshots`, {
    method: 'POST',
    body,
  });

export const removeCompetitor = (id: string) =>
  bff<void>(`competitors/${id}`, { method: 'DELETE' });

/** Today's pace against the weekly average pace. */
export function trend(m: CompetitorMetrics): 'up' | 'down' | 'flat' {
  const perDayFromWeek = m.salesWeekly / 7;
  if (m.salesDaily > perDayFromWeek * 1.05) return 'up';
  if (m.salesDaily < perDayFromWeek * 0.95) return 'down';
  return 'flat';
}

/** Only http(s) links are rendered as links; anything else (e.g. javascript:) stays plain text. */
export function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
