'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount } from '@/lib/money';

interface Radar {
  under1h: number;
  under4h: number;
  under8h: number;
  overdue: number;
  noDeadline: number;
}

interface ExceptionRow {
  id: string;
  channel: string;
  externalOrderNo: string | null;
  currency: string;
  total: string;
  slaDeadline: string | null;
  netProfit: string | null;
  profitMargin: string | null;
  exceptionType: string;
  exceptionNote: string | null;
}

export type ExceptionType =
  | 'SLA_CRITICAL'
  | 'LOSS_ORDER'
  | 'MISSING_ADDRESS'
  | 'STOCK_CONFLICT'
  | 'RULE_FLAG';

export const EXCEPTION_LABEL: Record<
  ExceptionType,
  { text: string; tone: string }
> = {
  SLA_CRITICAL: { text: 'SLA kritik', tone: 'bg-red-50 text-red-700' },
  STOCK_CONFLICT: {
    text: 'Stok çakışması',
    tone: 'bg-amber-50 text-amber-700',
  },
  MISSING_ADDRESS: { text: 'Eksik adres', tone: 'bg-amber-50 text-amber-700' },
  LOSS_ORDER: { text: 'Zararına sipariş', tone: 'bg-red-50 text-red-700' },
  RULE_FLAG: { text: 'Kural uyarısı', tone: 'bg-indigo-50 text-indigo-700' },
};

const UNKNOWN_EXCEPTION = {
  text: 'Uyarı',
  tone: 'bg-slate-100 text-slate-700',
};

/** Safe lookup for exception badges so an unknown backend type never crashes the queue. */
export function exceptionBadge(type: string): { text: string; tone: string } {
  if (Object.hasOwn(EXCEPTION_LABEL, type)) {
    return EXCEPTION_LABEL[type as ExceptionType];
  }
  return {
    text: type || UNKNOWN_EXCEPTION.text,
    tone: UNKNOWN_EXCEPTION.tone,
  };
}

/** Whole minutes left (negative when late), as "2 sa 10 dk" or "35 dk gecikti". */
export function timeLeft(deadline: string | null, now: number): string {
  if (!deadline) return '—';
  const mins = Math.round((new Date(deadline).getTime() - now) / 60_000);
  const abs = Math.abs(mins);
  const text =
    abs >= 60 ? `${Math.floor(abs / 60)} sa ${abs % 60} dk` : `${abs} dk`;
  return mins < 0 ? `${text} gecikti` : text;
}

const BUCKETS: {
  key: Exclude<keyof Radar, 'noDeadline'>;
  label: string;
  tone: string;
}[] = [
  { key: 'overdue', label: 'Geciken', tone: 'border-l-red-600 text-red-700' },
  {
    key: 'under1h',
    label: '1 saat içinde',
    tone: 'border-l-red-400 text-red-600',
  },
  {
    key: 'under4h',
    label: '4 saat içinde',
    tone: 'border-l-amber-500 text-amber-700',
  },
  {
    key: 'under8h',
    label: '8 saat içinde',
    tone: 'border-l-sky-500 text-sky-700',
  },
];

const PER_PAGE = 8;

/** PH2: SLA radar (ship-by deadlines) and the exception queue of unshipped orders. */
export function SlaExceptions() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const radar = useQuery({
    queryKey: ['dashboard', 'sla-radar'],
    queryFn: () => bff<{ data: Radar }>('dashboard/sla-radar'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });
  const exceptions = useQuery({
    queryKey: ['orders', 'exceptions', page],
    queryFn: () =>
      bff<{ data: ExceptionRow[]; meta: { total: number } }>(
        `orders/exceptions?page=${page}&per_page=${PER_PAGE}`,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const clearFlag = useMutation({
    mutationFn: (orderId: string) =>
      bff<{ data: { id: string; cleared: boolean } }>(
        `orders/${orderId}/clear-rule-flag`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      toast.success('Kural uyarısı kaldırıldı');
      void qc.invalidateQueries({ queryKey: ['orders', 'exceptions'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const now = exceptions.dataUpdatedAt || 0;
  // Without data (a page failed to load) keep the current page, so the user can go back.
  const pages = exceptions.data
    ? Math.max(1, Math.ceil(exceptions.data.meta.total / PER_PAGE))
    : page;
  // Clearing the last row of the last page leaves that page empty.
  if (exceptions.data && !exceptions.isPlaceholderData && page > pages)
    setPage(pages);

  // 403 (no orders:read) or an empty tenant: nothing useful to show, so stay out of the way.
  if (radar.isError && exceptions.isError) return null;

  return (
    <section
      aria-label="SLA radarı ve istisnalar"
      className="mt-6 grid gap-6 lg:grid-cols-5"
    >
      <div className="saas-card lg:col-span-2">
        <div className="border-b px-5 py-4">
          <h2 className="font-display text-[15px] font-bold text-brand-navy">
            SLA Radarı
          </h2>
          <p className="text-xs text-muted-foreground">
            Kargoya verilmesi gereken siparişler (kümülatif)
          </p>
        </div>
        <div className="p-5">
          <div className="grid grid-cols-2 gap-3">
            {BUCKETS.map((b) => (
              <div
                key={b.key}
                className={`rounded-lg border border-l-4 p-3 ${b.tone}`}
              >
                {radar.isLoading ? (
                  <Skeleton className="h-7 w-10" />
                ) : (
                  <p className="num font-display text-2xl font-bold">
                    {radar.data ? radar.data[b.key] : '—'}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">{b.label}</p>
              </div>
            ))}
          </div>
          {radar.data && radar.data.noDeadline > 0 && (
            <p className="mt-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
              {radar.data.noDeadline} siparişin kargo son tarihi bilinmiyor; bu
              sayılara dahil değil.
            </p>
          )}
        </div>
        {radar.isError && (
          <p role="alert" className="px-5 pb-4 text-xs text-red-600">
            {errorMessage(radar.error)}
          </p>
        )}
      </div>

      <div className="saas-card lg:col-span-3">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div>
            <h2 className="font-display text-[15px] font-bold text-brand-navy">
              İstisna Kuyruğu
            </h2>
            <p className="text-xs text-muted-foreground">
              {exceptions.data
                ? `${exceptions.data.meta.total} sipariş dikkat bekliyor`
                : 'En acil siparişler'}
            </p>
          </div>
          <Link
            href="/orders"
            className="text-xs font-medium text-brand-orange-600 hover:underline"
          >
            Siparişler
          </Link>
        </div>
        {exceptions.isLoading ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : exceptions.isError ? (
          <p role="alert" className="p-5 text-sm text-red-600">
            {errorMessage(exceptions.error)}
          </p>
        ) : exceptions.data && exceptions.data.data.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">
            Dikkat bekleyen sipariş yok.
          </p>
        ) : (
          <ul className="divide-y">
            {exceptions.data?.data.map((e) => {
              const label = exceptionBadge(e.exceptionType);
              const clearing =
                clearFlag.isPending && clearFlag.variables === e.id;
              return (
                <li
                  key={e.id}
                  className="flex items-center gap-3 px-5 py-3 hover:bg-muted/60"
                >
                  <Link
                    href={`/orders/${e.id}`}
                    className="flex min-w-0 flex-1 items-center gap-3"
                  >
                    <MarketplaceBadge channel={e.channel} />
                    <span className="min-w-0 flex-1">
                      <span className="num block truncate text-sm font-medium">
                        {e.externalOrderNo ?? e.id.slice(0, 8)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {e.exceptionNote ??
                          `Süre: ${timeLeft(e.slaDeadline, now)}`}
                      </span>
                    </span>
                    {e.netProfit !== null && (
                      <span
                        className={`num text-xs font-semibold ${Number(e.netProfit) < 0 ? 'text-red-600' : 'text-emerald-700'}`}
                      >
                        {formatAmount(e.netProfit, e.currency)}
                      </span>
                    )}
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${label.tone}`}
                    >
                      {label.text}
                    </span>
                  </Link>
                  {e.exceptionType === 'RULE_FLAG' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 px-2 text-xs"
                      disabled={clearing}
                      onClick={() => clearFlag.mutate(e.id)}
                    >
                      {clearing ? 'Kaldırılıyor…' : 'İşareti kaldır'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between border-t px-5 py-3 text-xs text-muted-foreground">
            <span className="num">
              Sayfa {page}/{pages}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || exceptions.isPlaceholderData}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Önceki
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= pages || exceptions.isPlaceholderData}
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
              >
                Sonraki
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
