'use client';

import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { ApiError, bff } from '@/lib/api';
import { PACKING_LIMIT, dayBefore, type ExceptionRow, type Radar } from '@/lib/command-center';
import type { Order, Page } from '@/lib/types';

const LIVE = { retry: false, refetchInterval: 60_000 } as const;

export interface Kpis {
  day: string;
  todaySales: { currency: string; orders: number; revenue: string; returned: number }[] | null;
  pendingShipment: number | null;
  lowStock: number | null;
  outOfStock?: number | null;
  lastOrderSyncAt?: string | null;
  integrationErrors: number | null;
}

export interface SalesRow {
  key: string;
  label: string;
  currency: string;
  orders: number;
  revenue: string;
}

/** Bir sayının durumu: yetki yoksa `hidden`; hata hiçbir zaman sıfır gibi gösterilmez. */
export type Count =
  | { state: 'hidden' | 'loading' | 'error'; value: null }
  | { state: 'ok'; value: number };

const HIDDEN: Count = { state: 'hidden', value: null };
const isForbidden = (e: unknown) => e instanceof ApiError && e.status === 403;

export function toCount<T>(
  q: Pick<UseQueryResult<T>, 'data' | 'isError' | 'error'>,
  pick: (data: T) => number | null,
): Count {
  if (q.isError) return isForbidden(q.error) ? HIDDEN : { state: 'error', value: null };
  if (q.data === undefined) return { state: 'loading', value: null };
  const value = pick(q.data);
  return value === null ? HIDDEN : { state: 'ok', value };
}

const path = (base: string, params: Record<string, string | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return `${base}?${q}`;
};

export const EXCEPTIONS_PER_PAGE = 8;

/** Anasayfanın canlı verileri; seçili firma varsa yalnız o firma. */
export function useCommandCenter({
  companyId,
  canInvoice,
  exceptionPage,
}: {
  companyId: string | null;
  canInvoice: boolean;
  exceptionPage: number;
}) {
  const company_id = companyId;
  const kpis = useQuery({
    queryKey: ['dashboard', 'kpis', companyId],
    queryFn: () => bff<{ data: Kpis }>(path('dashboard/kpis', { company_id })),
    select: (r) => r.data,
    ...LIVE,
  });
  const radar = useQuery({
    queryKey: ['dashboard', 'sla-radar', companyId],
    queryFn: () => bff<{ data: Radar }>(path('dashboard/sla-radar', { company_id })),
    select: (r) => r.data,
    ...LIVE,
  });
  const exceptions = useQuery({
    queryKey: ['orders', 'exceptions', companyId, exceptionPage],
    queryFn: () =>
      bff<{ data: ExceptionRow[]; meta: { total: number } }>(
        path('orders/exceptions', {
          page: String(exceptionPage),
          per_page: String(EXCEPTIONS_PER_PAGE),
          company_id,
        }),
      ),
    placeholderData: keepPreviousData,
    ...LIVE,
  });
  const newOrders = useQuery({
    queryKey: ['orders', 'list', 'new-count', companyId],
    queryFn: () =>
      bff<Page<Order>>(path('orders', { page: '1', per_page: '1', status: 'created', company_id })),
    ...LIVE,
  });
  const packing = useQuery({
    queryKey: ['pickpack', 'queue', 'count', companyId],
    queryFn: () =>
      bff<{ data: unknown[] }>(path('pickpack/queue', { limit: String(PACKING_LIMIT), company_id })),
    ...LIVE,
  });
  const questions = useQuery({
    queryKey: ['channel-questions', 'waiting-count', companyId],
    queryFn: () =>
      bff<{ meta: { waiting: number } }>(
        path('channel-questions', { page: '1', per_page: '1', company_id }),
      ),
    ...LIVE,
  });
  const buybox = useQuery({
    queryKey: ['channel-buybox', 'lost-count', companyId],
    queryFn: () =>
      bff<{ meta: { lost: number } }>(
        path('channel-buybox', { page: '1', per_page: '1', company_id }),
      ),
    ...LIVE,
  });

  const today = kpis.data?.day ?? '';
  const canSales = !!kpis.data?.todaySales;
  const week = useQuery({
    queryKey: ['reports', 'sales', 'week', today, companyId],
    queryFn: () =>
      bff<{ data: SalesRow[] }>(
        path('reports/sales', { from: dayBefore(today, 6), to: today, group_by: 'day', company_id }),
      ),
    select: (r) => r.data,
    enabled: canSales,
    ...LIVE,
  });
  const channels = useQuery({
    queryKey: ['reports', 'sales', 'channels', today, companyId],
    queryFn: () =>
      bff<{ data: SalesRow[] }>(
        path('reports/sales', { from: today, to: today, group_by: 'channel', company_id }),
      ),
    select: (r) => r.data,
    enabled: canSales,
    ...LIVE,
  });

  return {
    kpis,
    radar,
    exceptions,
    week,
    channels,
    counts: {
      newOrders: toCount(newOrders, (r) => r.meta.total),
      packing: toCount(packing, (r) => r.data.length),
      questions: toCount(questions, (r) => r.meta.waiting),
      buyboxLost: toCount(buybox, (r) => r.meta.lost),
      pendingShipment: toCount(kpis, (k) => k.pendingShipment),
      lowStock: toCount(kpis, (k) => k.lowStock),
      outOfStock: toCount(kpis, (k) => k.outOfStock ?? null),
      integrationErrors: toCount(kpis, (k) => k.integrationErrors),
      invoices: usePendingInvoices(companyId, canInvoice),
    },
  };
}

/** Toplam için bakılan en çok firma; fazlası varsa sayı eksik olacağından gösterilmez. */
const MAX_COMPANIES = 20;

/** Faturası kesilmemiş siparişler. Uç firma bazlıdır; biri yüklenemezse toplam gösterilmez. */
export function usePendingInvoices(companyId: string | null, enabled: boolean): Count {
  const companies = useQuery({
    queryKey: ['companies', 'active-ids'],
    queryFn: () =>
      bff<Page<{ id: string }>>(`companies?page=1&per_page=${MAX_COMPANIES}&status=active`),
    enabled: enabled && !companyId,
    retry: false,
  });
  const ids = companyId ? [companyId] : (companies.data?.data.map((c) => c.id) ?? []);
  const results = useQueries({
    queries: (enabled ? ids : []).map((id) => ({
      queryKey: ['e-invoice', 'pending', 'count', id],
      queryFn: () =>
        bff<Page<Order>>(`companies/${id}/e-invoices/pending-orders?page=1&per_page=1`),
      ...LIVE,
    })),
  });
  if (!enabled) return HIDDEN;
  if (!companyId) {
    if (companies.isError) return toCount(companies, () => 0);
    if (!companies.data) return { state: 'loading', value: null };
    if (companies.data.meta.total > MAX_COMPANIES) return { state: 'error', value: null };
  }
  if (results.some((r) => r.isError)) return { state: 'error', value: null };
  if (results.some((r) => !r.data)) return { state: 'loading', value: null };
  return { state: 'ok', value: results.reduce((n, r) => n + (r.data?.meta.total ?? 0), 0) };
}

export function useClearRuleFlag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) =>
      bff<{ data: { id: string; cleared: boolean } }>(`orders/${orderId}/clear-rule-flag`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders', 'exceptions'] }),
  });
}
