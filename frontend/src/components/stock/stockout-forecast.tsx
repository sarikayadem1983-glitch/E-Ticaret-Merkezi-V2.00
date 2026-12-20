'use client';

import { useQuery } from '@tanstack/react-query';
import { bff, errorMessage } from '@/lib/api';

export interface AtpRow {
  variantId: string;
  sku: string | null;
  productName: string | null;
  physical: number;
  reserved: number;
  safety: number;
  atp: number;
  dailySalesVelocity: number;
  daysUntilStockout: number | null;
  severity: 'critical' | 'warning' | 'ok' | 'none';
}

/** Rows that run out within two weeks, soonest first. */
export function atRisk(rows: AtpRow[]): AtpRow[] {
  return rows
    .filter((r) => r.severity === 'critical' || r.severity === 'warning')
    .sort(
      (a, b) =>
        (a.daysUntilStockout ?? Infinity) - (b.daysUntilStockout ?? Infinity),
    );
}

const TONE = {
  critical: 'bg-[var(--danger-red-soft)] text-[var(--danger-red-dark)]',
  warning: 'bg-[var(--warn-amber-soft)] text-[var(--warn-amber-text)]',
} as const;

export function StockoutForecast({ companyId }: { companyId: string }) {
  const q = useQuery({
    queryKey: ['warehouse', 'atp', companyId],
    queryFn: () =>
      bff<{ data: AtpRow[] }>(
        `warehouse/atp?per_page=100${companyId ? `&company_id=${companyId}` : ''}`,
      ),
  });
  const rows = atRisk(q.data?.data ?? []).slice(0, 10);

  return (
    <section className="saas-card mb-4" aria-label="Stok tükenme tahmini">
      <h2 className="font-display border-b border-[var(--border-default)] px-4 py-3 text-[15px] font-bold">
        Stok tükenme tahmini
        <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
          son 14 gün satış hızına göre, ilk 100 ürün
        </span>
      </h2>
      {q.isError ? (
        <p role="alert" className="p-4 text-sm text-[var(--danger-red-dark)]">
          {errorMessage(q.error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-[var(--text-muted)]">
          {q.isPending
            ? 'Yükleniyor…'
            : '14 gün içinde tükenecek ürün görünmüyor.'}
        </p>
      ) : (
        <table className="ops-table">
          <thead>
            <tr>
              <th>Ürün</th>
              <th>Kullanılabilir</th>
              <th>Günlük satış</th>
              <th>Tükenme</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.variantId}>
                <td>
                  {r.productName ?? '—'}
                  <span className="block text-xs text-[var(--text-muted)]">
                    {r.sku}
                  </span>
                </td>
                <td className="tabular-nums">{r.atp}</td>
                <td className="tabular-nums">
                  {r.dailySalesVelocity.toLocaleString('tr-TR', {
                    maximumFractionDigits: 1,
                  })}
                </td>
                <td>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${TONE[r.severity as 'critical' | 'warning']}`}
                  >
                    {r.daysUntilStockout !== null && r.daysUntilStockout < 1
                      ? 'bugün'
                      : `${Math.floor(r.daysUntilStockout ?? 0)} gün`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
