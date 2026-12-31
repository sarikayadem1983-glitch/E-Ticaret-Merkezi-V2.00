'use client';

import Link from 'next/link';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { Skeleton } from '@/components/ui/skeleton';
import type { Kpis, SalesRow } from '@/hooks/command-center';
import { slaBars, weekBars, type Radar } from '@/lib/command-center';
import { formatAmount } from '@/lib/money';
import { channelName, formatDateTime } from '@/lib/orders';

const FAILED = (
  <p className="mt-3 text-sm text-[#b91c1c]">Yüklenemedi. Biraz sonra yeniden denenecek.</p>
);

export function SalesCard({
  day,
  sales,
  week,
  weekFailed,
}: {
  day: string;
  sales: NonNullable<Kpis['todaySales']>;
  week: SalesRow[] | undefined;
  weekFailed: boolean;
}) {
  const orders = sales.reduce((n, s) => n + s.orders, 0);
  const rows = week ?? [];
  const currency = rows.some((r) => r.currency === 'TRY') || !rows[0] ? 'TRY' : rows[0].currency;
  const bars = weekBars(day, rows, currency);
  return (
    <section className="saas-card flex flex-[1_0_auto] flex-col px-5 py-4.5">
      <h2 className="text-base font-bold text-[var(--text-primary)]">Bugünkü satış</h2>
      <div className="num mt-1 text-[34px] leading-tight font-bold break-words text-[var(--text-primary)]">
        {sales.length
          ? sales.map((s) => <div key={s.currency}>{formatAmount(s.revenue, s.currency)}</div>)
          : formatAmount('0')}
      </div>
      <div className="text-sm text-[var(--text-muted)]">{orders} sipariş</div>
      {weekFailed ? (
        FAILED
      ) : !week ? (
        <Skeleton className="mt-4 h-32 w-full" />
      ) : (
        <div
          role="img"
          aria-label={`Son 7 günün satışları (${currency}): ${bars
            .map((b) => `${b.label} ${formatAmount(b.amount, currency)}`)
            .join(', ')}`}
          className="mt-4 grid min-h-32 flex-1 grid-cols-7 gap-2"
        >
          {bars.map((b) => (
            <div
              key={b.day}
              title={`${b.label}: ${formatAmount(b.amount, currency)}`}
              className="flex min-w-0 flex-col items-center justify-end gap-1.5 text-xs text-[var(--text-muted)]"
            >
              <span className="relative w-full flex-1">
                <span
                  className="absolute inset-x-0 bottom-0 min-h-0.5 rounded"
                  style={{
                    height: `${b.percent}%`,
                    background: b.label === 'Bugün' ? '#f97316' : 'var(--chart-bar)',
                  }}
                />
              </span>
              {b.label}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function SlaCard({ radar, failed }: { radar: Radar | undefined; failed: boolean }) {
  return (
    <section className="saas-card px-5 py-4.5">
      <h2 className="mb-2.5 text-base font-bold text-[var(--text-primary)]">
        Kargoya kalan süre
      </h2>
      {failed ? (
        FAILED
      ) : !radar ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        slaBars(radar).map((b) => (
          <div
            key={b.label}
            className="grid min-h-8 grid-cols-[112px_minmax(0,1fr)_auto] items-center gap-3 text-[15px]"
          >
            <span>{b.label}</span>
            <span className="h-3 rounded bg-[var(--chart-track)]">
              <span
                className="block h-3 rounded"
                style={{ width: `${b.percent}%`, background: b.color }}
              />
            </span>
            <strong className="num min-w-5 text-right text-[var(--text-primary)]">
              {b.count}
            </strong>
          </div>
        ))
      )}
    </section>
  );
}

const DAY_MS = 24 * 3_600_000;

export function StoresCard({
  channels,
  failed,
  errors,
  lastOrderSyncAt,
  hasCompany = false,
  now,
}: {
  channels: SalesRow[] | undefined;
  failed: boolean;
  errors: number;
  lastOrderSyncAt?: string | null;
  hasCompany?: boolean;
  now?: number;
}) {
  const orders = new Map<string, number>();
  for (const c of channels ?? []) orders.set(c.key, (orders.get(c.key) ?? 0) + c.orders);
  const row =
    'flex min-h-[46px] items-center gap-3 border-t border-[var(--border-table)] text-[15px]';
  const syncMs = lastOrderSyncAt ? Date.parse(lastOrderSyncAt) : Number.NaN;
  const syncLabel = lastOrderSyncAt
    ? Number.isNaN(syncMs)
      ? lastOrderSyncAt
      : formatDateTime(lastOrderSyncAt)
    : null;
  const syncStale =
    syncLabel !== null &&
    now !== undefined &&
    !Number.isNaN(syncMs) &&
    now - syncMs > DAY_MS;

  return (
    <section className="saas-card px-5 pt-4.5 pb-2.5">
      <h2 className="mb-1.5 text-base font-bold text-[var(--text-primary)]">Mağazalar</h2>
      {failed ? (
        FAILED
      ) : !channels ? (
        <Skeleton className="h-24 w-full" />
      ) : orders.size === 0 ? (
        <p className={row}>Bugün sipariş gelmedi</p>
      ) : (
        [...orders].map(([key, count]) => (
          <div key={key} className={row}>
            <MarketplaceBadge channel={key} />
            <strong className="font-semibold text-[var(--text-primary)]">
              {channelName(key)}
            </strong>
            <span className="num ml-auto text-sm">{count} sipariş</span>
          </div>
        ))
      )}
      {syncLabel ? (
        syncStale ? (
          <Link
            href="/integrations"
            className={`${row} font-medium text-[#b45309] hover:underline`}
          >
            Son sipariş çekme: {syncLabel}
          </Link>
        ) : (
          <p className={`${row} text-sm text-[var(--text-muted)]`}>
            Son sipariş çekme: {syncLabel}
          </p>
        )
      ) : lastOrderSyncAt === null && hasCompany ? (
        <Link
          href="/integrations"
          className={`${row} font-medium text-[#b45309] hover:underline`}
        >
          Henüz sipariş çekilmedi
        </Link>
      ) : null}
      {errors > 0 && (
        <Link href="/integrations" className={`${row} font-medium text-[#b91c1c] hover:underline`}>
          Eşitleme hatası: {errors} (son 7 gün)
        </Link>
      )}
    </section>
  );
}
