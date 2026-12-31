'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { MissingCostNotice } from '@/components/profit/missing-cost-notice';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { MARKETPLACES, type MarketplaceCode } from '@/lib/marketplaces';
import { formatIsoDay, formatNumberAmount } from '@/lib/money';
import {
  RECON_LABEL,
  buildPnl,
  toNumber,
  type ProfitChannelRow,
  type ReconRow,
  type ReconSummary,
} from '@/services/finance';

const tl = (n: number) => formatNumberAmount(n, 'TRY');

const day = (d: Date) => d.toISOString().slice(0, 10);

export default function FinancePage() {
  const {
    companyId: picked,
    setCompanyId: setPicked,
    locked: companyLocked,
  } = useCompanyFilter();
  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'active',
    perPage: 100,
  });
  const list = companies.data?.data ?? [];
  const companyId = picked || list[0]?.id || '';

  const [range] = useState(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    return { from: day(from), to: day(to) };
  });

  const pnl = useQuery({
    queryKey: ['finance', 'pnl', companyId, range],
    queryFn: () =>
      bff<{ data: ProfitChannelRow[] }>(
        `profit/report?from=${range.from}&to=${range.to}&group_by=channel&company_id=${companyId}`,
      ),
    enabled: !!companyId,
  });
  const recon = useQuery({
    queryKey: ['finance', 'recon', companyId],
    queryFn: () =>
      bff<{ data: { rows: ReconRow[]; summary: ReconSummary } }>(
        `companies/${companyId}/settlements/reconciliation?onlyDiscrepancies=true`,
      ),
    enabled: !!companyId,
  });

  const { lines, net, missingCostItems, unlinkedItems } = buildPnl(
    pnl.data?.data ?? [],
  );
  const pnlIncomplete = missingCostItems > 0 || unlinkedItems > 0;
  const rows = (recon.data?.data.rows ?? []).slice(0, 50);
  const summary = recon.data?.data.summary;
  const settledCount = summary
    ? summary.matchedCount + summary.underpaidCount + summary.overpaidCount
    : 0;
  const hasAnySettlement = summary
    ? settledCount > 0 || (summary.unmatchedSettlementCount ?? 0) > 0
    : false;
  const settledDiscrepancy = summary
    ? settledCount === 0
      ? 0
      : toNumber(summary.totalDiscrepancy)
    : 0;

  return (
    <div>
      <PageHeader
        title="Kâr-Zarar & Mutabakat"
        description="Son 30 gün kâr-zarar ve pazaryeri hak ediş farkları."
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label htmlFor="fin-company" className="text-sm font-medium">
          Firma
        </label>
        <select
          id="fin-company"
          value={companyId}
          disabled={companyLocked}
          title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
          onChange={(e) => setPicked(e.target.value)}
          className="h-9 rounded-lg border border-[var(--border-default)] bg-white px-3 text-sm disabled:opacity-50"
        >
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="saas-card p-5 lg:col-span-5" aria-label="Kâr-zarar">
          <h2 className="font-display mb-3 text-[15px] font-bold">
            Kâr-zarar ({formatIsoDay(range.from)} – {formatIsoDay(range.to)})
          </h2>
          {pnl.isError ? (
            <p role="alert" className="text-sm text-[var(--danger-red-dark)]">
              {errorMessage(pnl.error)}
            </p>
          ) : (
            <>
              <dl className="space-y-2 text-sm">
                {lines.map(({ label, value }) => (
                  <div key={label} className="flex justify-between">
                    <dt className="text-[var(--text-body)]">{label}</dt>
                    <dd
                      className={`tabular-nums ${value < 0 ? 'text-[var(--danger-red-dark)]' : ''}`}
                    >
                      {tl(value)}
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-[var(--border-default)] pt-2 font-semibold">
                  <dt className="flex items-center gap-1.5">
                    <span>Net kâr</span>
                    {pnlIncomplete && (
                      <span className="rounded bg-[var(--warn-amber-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--warn-amber-text)]">
                        eksik veriyle
                      </span>
                    )}
                  </dt>
                  <dd
                    className={`tabular-nums ${
                      net < 0
                        ? 'text-[var(--danger-red-dark)]'
                        : pnlIncomplete
                          ? 'text-[var(--warn-amber-text)]'
                          : 'text-[var(--finance-green-dark)]'
                    }`}
                  >
                    {tl(net)}
                  </dd>
                </div>
              </dl>
              <MissingCostNotice
                missingCostItems={missingCostItems}
                unlinkedItems={unlinkedItems}
                companyId={companyId}
                className="mt-4"
              />
            </>
          )}
        </section>
        <section
          className="saas-card overflow-x-auto lg:col-span-7"
          aria-label="Hak ediş mutabakatı"
        >
          <h2 className="font-display border-b border-[var(--border-default)] px-4 py-3 text-[15px] font-bold">
            Pazaryeri Hak Ediş Farkları
          </h2>
          {summary && (
            <p className="border-b border-[var(--border-default)] px-4 py-2 text-xs text-[var(--text-muted)]">
              {summary.orderCount} sipariş · {summary.underpaidCount} eksik ·{' '}
              {summary.overpaidCount} fazla · {summary.unsettledCount} hakediş
              bekleniyor
              {summary.totalAwaitingGross !== undefined &&
                ` · Hakediş bekleyen: ${tl(toNumber(summary.totalAwaitingGross))}`}
              {' · '}toplam fark (gelen hakedişler): {tl(settledDiscrepancy)}
            </p>
          )}
          {summary && !hasAnySettlement && (
            <p className="border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-4 py-2 text-xs text-[var(--text-muted)]">
              Bu dönem için hakediş verisi gelmedi.
            </p>
          )}
          {recon.isError ? (
            <p
              role="alert"
              className="p-4 text-sm text-[var(--danger-red-dark)]"
            >
              {errorMessage(recon.error)}
            </p>
          ) : rows.length === 0 ? (
            summary && !hasAnySettlement ? null : (
              <p className="p-4 text-sm text-[var(--text-muted)]">
                {recon.isPending ? 'Yükleniyor…' : 'Gelen hakedişlerde fark yok.'}
              </p>
            )
          ) : (
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Pazaryeri</th>
                  <th>Sipariş no</th>
                  <th>Beklenen</th>
                  <th>Ödenen</th>
                  <th>Fark / Durum</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const diff = toNumber(r.discrepancy);
                  const known = r.channel in MARKETPLACES;
                  const isUnsettled = r.status === 'unsettled';
                  const badgeCls =
                    r.status === 'unsettled'
                      ? 'bg-slate-100 text-slate-700'
                      : r.status === 'underpaid'
                        ? 'bg-[var(--danger-red-soft)] text-[var(--danger-red-dark)]'
                        : r.status === 'overpaid'
                          ? 'bg-[var(--warn-amber-soft)] text-[var(--warn-amber-text)]'
                          : 'bg-emerald-50 text-emerald-700';
                  return (
                    <tr key={r.orderId}>
                      <td>
                        {known ? (
                          <MarketplaceBadge
                            code={r.channel as MarketplaceCode}
                            showName
                          />
                        ) : (
                          r.channel
                        )}
                      </td>
                      <td className="tabular-nums">
                        {r.externalOrderNo ?? '—'}
                      </td>
                      <td className="tabular-nums">
                        {tl(toNumber(r.expectedNet))}
                      </td>
                      <td className="tabular-nums">
                        {isUnsettled ? '—' : tl(toNumber(r.paidNet))}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${badgeCls}`}
                          >
                            {RECON_LABEL[r.status]}
                            {!isUnsettled && diff !== 0 && ` ${tl(diff)}`}
                          </span>
                          {isUnsettled && (
                            <span className="text-xs text-[var(--text-muted)]">
                              —
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
