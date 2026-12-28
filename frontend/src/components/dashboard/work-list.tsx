'use client';

import Link from 'next/link';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Task, TaskKind, TaskTone } from '@/lib/command-center';
import { cn } from '@/lib/utils';

export type WorkFilter = TaskKind | '';

const FILTERS: { key: WorkFilter; label: string }[] = [
  { key: '', label: 'Tümü' },
  { key: 'kargo', label: 'Kargo' },
  { key: 'paket', label: 'Paket' },
  { key: 'siparis', label: 'Sipariş' },
  { key: 'fatura', label: 'Fatura' },
  { key: 'soru', label: 'Soru' },
  { key: 'diger', label: 'Stok, satış, bağlantı' },
];

const TONE: Record<TaskTone, string> = {
  red: 'bg-[#fee2e2] text-[#b91c1c]',
  amber: 'bg-[#ffedd5] text-[#9a3412]',
  neutral: 'bg-[#f1f5f9] text-[#334155]',
};

export function WorkList({
  tasks,
  filter,
  onFilter,
  loading,
  incomplete,
  page,
  pages,
  onPage,
  paging,
  clearing,
  onClear,
}: {
  tasks: Task[];
  filter: WorkFilter;
  onFilter: (f: WorkFilter) => void;
  loading: boolean;
  /** Kaynaklardan biri yüklenemedi; liste eksik olabilir. */
  incomplete: boolean;
  page: number;
  pages: number;
  onPage: (page: number) => void;
  paging: boolean;
  clearing: string | null;
  onClear: (orderId: string) => void;
}) {
  const shown = tasks.filter((t) => !filter || t.kind === filter);
  return (
    <section
      id="isler"
      aria-label="Yapılacaklar"
      className="saas-card min-w-0 flex-[2_1_480px] scroll-mt-20 overflow-hidden"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-default)] px-5 pt-4 pb-3.5">
        <h2 className="text-xl font-bold text-[var(--text-primary)]">Sıradaki işler</h2>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => onFilter(f.key)}
              className={cn(
                'min-h-11 rounded-lg border px-3.5 text-sm font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#f97316]',
                filter === f.key
                  ? 'border-[#0f172a] bg-[#0f172a] text-white'
                  : 'border-[#cbd5e1] bg-white text-[var(--text-body)] hover:bg-[var(--bg-canvas)]',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {incomplete && (
        <p
          role="alert"
          className="border-b border-[var(--border-table)] bg-[#fee2e2] px-5 py-2.5 text-sm text-[#b91c1c]"
        >
          Bazı işler yüklenemedi. Liste eksik olabilir.
        </p>
      )}
      {shown.map((t) => (
        <div
          key={t.key}
          className="flex min-h-[72px] flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--border-table)] px-5 py-3 last:border-b-0"
        >
          <div className="flex min-w-0 flex-[1_1_250px] items-center gap-3">
            {t.channel && <MarketplaceBadge channel={t.channel} />}
            <div className="min-w-0">
              <strong className="num font-semibold break-words text-[var(--text-primary)]">
                {t.title}
              </strong>
              <div className="text-sm text-[var(--text-muted)]">{t.sub}</div>
            </div>
          </div>
          <span className={cn('num rounded-md px-2.5 py-1 text-sm font-semibold', TONE[t.tone])}>
            {t.when}
          </span>
          <div className="flex flex-wrap gap-2">
            {t.clearId && (
              <Button
                variant="outline"
                size="lg"
                disabled={clearing === t.clearId}
                onClick={() => onClear(t.clearId!)}
              >
                {clearing === t.clearId ? 'Kaldırılıyor…' : 'İşareti kaldır'}
              </Button>
            )}
            <Button asChild variant="outline" size="lg" className="min-w-[138px]">
              <Link href={t.href}>{t.action}</Link>
            </Button>
          </div>
        </div>
      ))}
      {loading && (
        <div className="space-y-2 p-5">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}
      {!loading && !incomplete && shown.length === 0 && (
        <p className="p-5 text-sm">
          {filter ? 'Bu grupta bekleyen iş yok.' : 'Bekleyen iş yok.'}
        </p>
      )}
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-default)] px-5 py-3 text-sm">
          <span className="num">
            Dikkat bekleyen siparişler: sayfa {page}/{pages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={page <= 1 || paging}
              onClick={() => onPage(page - 1)}
            >
              Önceki
            </Button>
            <Button
              variant="outline"
              disabled={page >= pages || paging}
              onClick={() => onPage(page + 1)}
            >
              Sonraki
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
