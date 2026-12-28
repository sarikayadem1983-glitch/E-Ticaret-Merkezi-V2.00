'use client';

import Link from 'next/link';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { useChannelAccounts, useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { MARKETPLACES, type MarketplaceCode } from '@/lib/marketplaces';

const CODES = Object.keys(MARKETPLACES) as MarketplaceCode[];

export default function IntegrationsPage() {
  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'active',
    perPage: 100,
  });
  const list = companies.data?.data ?? [];
  const {
    companyId: picked,
    setCompanyId: setPicked,
    locked: companyLocked,
  } = useCompanyFilter();
  const companyId = picked || list[0]?.id || '';
  const accounts = useChannelAccounts(companyId);
  const byChannel = new Map(
    (accounts.data ?? []).map((a) => [a.channel as MarketplaceCode, a]),
  );

  return (
    <div>
      <PageHeader
        title="Entegrasyonlar & Portal"
        description="Firmanın pazaryeri bağlantıları. Bağlantı kurmak ve test etmek için firmanın sayfasına git."
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label htmlFor="int-company" className="text-sm font-medium">
          Firma
        </label>
        <select
          id="int-company"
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
      {companies.isError || accounts.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-red-dark)]">
          Bağlantı bilgileri yüklenemedi. Sayfayı yenileyip tekrar dene.
        </p>
      ) : !companyId && !companies.isPending ? (
        <p className="text-sm text-[var(--text-muted)]">
          Henüz firma yok.{' '}
          <Link
            href="/companies"
            className="font-medium text-[var(--accent-orange-hover)] underline"
          >
            Firma ekle
          </Link>
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CODES.map((code) => {
            const acc = byChannel.get(code);
            const state = !acc
              ? {
                  text: 'Bağlı değil',
                  cls: 'bg-slate-100 text-[var(--text-muted)]',
                }
              : acc.isActive
                ? {
                    text: 'Bağlı',
                    cls: 'bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]',
                  }
                : {
                    text: 'Pasif',
                    cls: 'bg-[var(--warn-amber-soft)] text-[var(--warn-amber-text)]',
                  };
            return (
              <li key={code} className="saas-card p-4">
                <div className="flex items-center justify-between">
                  <MarketplaceBadge code={code} showName />
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${state.cls}`}
                  >
                    {state.text}
                  </span>
                </div>
                <p className="mt-3 text-xs text-[var(--text-muted)]">
                  {acc
                    ? `Hesap: ${acc.name}`
                    : `${MARKETPLACES[code].name} henüz bağlanmadı`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-sm">
        <Link
          href={companyId ? `/companies/${companyId}` : '/companies'}
          className="font-medium text-[var(--accent-orange-hover)] underline underline-offset-2"
        >
          Firmalar ve bağlantı ayarları
        </Link>
      </p>
    </div>
  );
}
