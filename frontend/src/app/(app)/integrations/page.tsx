'use client';

import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { MARKETPLACES } from '@/lib/marketplaces';
import { INTEGRATIONS } from '@/services/ops';

const OTHERS = [
  {
    name: 'Kargo (Yurtiçi, Aras, MNG, Sürat, HepsiJet, Trendyol Express)',
    state: 'Kısmen bağlı',
  },
  { name: 'Muhasebe (e-Fatura / e-Arşiv)', state: 'Bağlı' },
];

export default function IntegrationsPage() {
  return (
    <div>
      <PageHeader
        title="Entegrasyonlar & Portal"
        description="Pazaryeri, kargo ve muhasebe bağlantıları. Bağlantı kurmak için firmanın sayfasına git."
        actions={
          <Button
            onClick={() =>
              toast.info(
                'Önizleme: gerçek senkron firma sayfasından başlatılır.',
              )
            }
          >
            <RefreshCw className="size-4" aria-hidden /> Tümünü Şimdi Senkronize
            Et
          </Button>
        }
      />
      <p className="mb-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
        Önizleme: durum ve son senkron saatleri örnek veridir. Gerçek durum
        firma sayfasındaki bağlantı testinden gelir.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {INTEGRATIONS.map((i) => (
          <li key={i.code} className="saas-card p-4">
            <div className="flex items-center justify-between">
              <MarketplaceBadge code={i.code} showName />
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${i.state === 'connected' ? 'bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]' : 'bg-slate-100 text-[var(--text-muted)]'}`}
              >
                {i.state === 'connected' ? 'Bağlı' : 'Bağlı değil'}
              </span>
            </div>
            <p className="mt-3 text-xs text-[var(--text-muted)] tabular-nums">
              {i.lastSync
                ? `Son senkron: bugün ${i.lastSync}`
                : `${MARKETPLACES[i.code].name} henüz bağlanmadı`}
            </p>
          </li>
        ))}
        {OTHERS.map((o) => (
          <li key={o.name} className="saas-card p-4 sm:col-span-2">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {o.name}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{o.state}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm">
        <Link
          href="/companies"
          className="font-medium text-[var(--accent-orange-hover)] underline underline-offset-2"
        >
          Firmalar ve bağlantı ayarları
        </Link>
      </p>
    </div>
  );
}
