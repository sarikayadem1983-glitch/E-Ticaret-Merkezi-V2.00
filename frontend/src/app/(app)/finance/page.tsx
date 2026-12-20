'use client';

import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { RECON, reconStatus } from '@/services/ops';

const PNL = [
  ['Brüt satış', 142300],
  ['Ürün maliyeti (COGS)', -78100],
  ['Pazaryeri komisyonu', -16400],
  ['Kargo', -9800],
  ['Ambalaj', -2100],
  ['Reklam', -6200],
] as const;

const tl = (n: number) =>
  n.toLocaleString('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    maximumFractionDigits: 2,
  });

export default function FinancePage() {
  const net = PNL.reduce((s, [, v]) => s + v, 0);
  return (
    <div>
      <PageHeader
        title="Kâr-Zarar & Mutabakat"
        description="Aylık P&L ve pazaryeri hak ediş kontrolü."
      />
      <p className="mb-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
        Önizleme: rakamlar örnek veridir; gerçek P&L ve ekstre eşleştirme
        sonraki aşamada bağlanacak.
      </p>
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="saas-card p-5 lg:col-span-5" aria-label="Aylık P&L">
          <h2 className="font-display mb-3 text-[15px] font-bold">
            Aylık P&L (Aralık)
          </h2>
          <dl className="space-y-2 text-sm">
            {PNL.map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <dt className="text-[var(--text-body)]">{k}</dt>
                <dd
                  className={`tabular-nums ${v < 0 ? 'text-[var(--danger-red-dark)]' : ''}`}
                >
                  {tl(v)}
                </dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-[var(--border-default)] pt-2 font-semibold">
              <dt>Net kâr</dt>
              <dd
                className={`tabular-nums ${net >= 0 ? 'text-[var(--finance-green-dark)]' : 'text-[var(--danger-red-dark)]'}`}
              >
                {tl(net)}
              </dd>
            </div>
          </dl>
        </section>
        <section
          className="saas-card overflow-x-auto lg:col-span-7"
          aria-label="Hak ediş mutabakatı"
        >
          <h2 className="font-display border-b border-[var(--border-default)] px-4 py-3 text-[15px] font-bold">
            Pazaryeri Hak Ediş & Mutabakat Kontrolü
          </h2>
          <table className="ops-table">
            <thead>
              <tr>
                <th>Pazaryeri</th>
                <th>Vade Tarihi</th>
                <th>Beklenen</th>
                <th>Pazaryeri Ekstresi</th>
                <th>Fark / Durum</th>
              </tr>
            </thead>
            <tbody>
              {RECON.map((r) => {
                const s = reconStatus(r);
                return (
                  <tr key={r.channel}>
                    <td>
                      <MarketplaceBadge code={r.channel} showName />
                    </td>
                    <td className="tabular-nums">{r.due}</td>
                    <td className="tabular-nums">{tl(r.expected)}</td>
                    <td className="tabular-nums">{tl(r.statement)}</td>
                    <td>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${s.diff === 0 ? 'bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]' : 'bg-[var(--danger-red-soft)] text-[var(--danger-red-dark)]'}`}
                      >
                        {s.label}
                        {s.diff !== 0 && ` ${tl(s.diff)}`}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
