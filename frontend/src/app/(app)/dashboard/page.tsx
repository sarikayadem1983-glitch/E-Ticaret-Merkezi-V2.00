'use client';

import {
  ArrowRight,
  Building2,
  CircleCheck,
  CirclePause,
  FileText,
  Package,
  Plus,
  ShoppingCart,
  Store,
} from 'lucide-react';
import Link from 'next/link';
import { KpiCards } from '@/components/dashboard/kpi-cards';
import { SlaExceptions } from '@/components/dashboard/sla-exceptions';
import { CompanyStatus, PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCompanies, useCompanySummary, useSession } from '@/hooks/queries';
import { cn } from '@/lib/utils';

function StatCard({
  label,
  value,
  icon: Icon,
  tone,
  loading,
}: {
  label: string;
  value: number | undefined;
  icon: typeof Building2;
  tone: 'navy' | 'orange' | 'green' | 'muted';
  loading: boolean;
}) {
  const tones = {
    navy: 'bg-brand-navy-50 text-brand-navy',
    orange: 'bg-brand-orange-50 text-brand-orange-600',
    green: 'bg-emerald-50 text-emerald-700',
    muted: 'bg-muted text-muted-foreground',
  };
  return (
    <div className="saas-card p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span className={cn('grid size-9 place-items-center rounded-lg', tones[tone])}>
          <Icon className="size-4.5" aria-hidden />
        </span>
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-16" />
      ) : (
        <p className="mt-2 text-3xl font-semibold text-brand-navy tabular-nums">{value ?? 0}</p>
      )}
    </div>
  );
}

/** Modules that are usable now; each links to its screen. */
const MODULES: {
  label: string;
  text: string;
  icon: typeof Store;
  href: string;
}[] = [
  {
    label: 'Siparişler',
    text: 'Elle siparişler; pazaryeri siparişleri entegrasyonla gelir',
    icon: ShoppingCart,
    href: '/orders',
  },
  {
    label: 'Ürünler ve Stok',
    text: 'Ürün kataloğu, toplu içe aktarma ve stok takibi',
    icon: Package,
    href: '/stock',
  },
  {
    label: 'Pazaryerleri',
    text: 'Trendyol ve Hepsiburada bağlantıları firma sayfasında',
    icon: Store,
    href: '/companies',
  },
  {
    label: 'e-Fatura',
    text: 'e-Fatura ve e-Arşiv entegrasyonu',
    icon: FileText,
    href: '/e-invoices',
  },
];

export default function DashboardPage() {
  const session = useSession();
  const summary = useCompanySummary();
  const recent = useCompanies({
    page: 1,
    search: '',
    status: 'all',
    perPage: 5,
  });
  const firstName = session.data?.user.name.split(' ')[0];
  const perms = session.data?.user.permissions ?? [];
  const canInvoice = perms.includes('*') || perms.includes('einvoice:manage');
  const modules = MODULES.filter((m) => m.href !== '/e-invoices' || canInvoice);

  return (
    <>
      <PageHeader
        title={firstName ? `Hoş geldiniz, ${firstName}` : 'Hoş geldiniz'}
        description={session.data?.user.tenant?.name}
        actions={
          <Button asChild variant="brand">
            <Link href="/companies/new">
              <Plus className="size-4" aria-hidden />
              Yeni firma
            </Link>
          </Button>
        }
      />

      <KpiCards />

      <SlaExceptions />

      <section aria-label="Firma özeti" className="mt-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Toplam firma"
          value={summary.data?.total}
          icon={Building2}
          tone="navy"
          loading={summary.isLoading}
        />
        <StatCard
          label="Aktif firma"
          value={summary.data?.active}
          icon={CircleCheck}
          tone="green"
          loading={summary.isLoading}
        />
        <StatCard
          label="Pasif firma"
          value={summary.data?.inactive}
          icon={CirclePause}
          tone="muted"
          loading={summary.isLoading}
        />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <section className="saas-card lg:col-span-3">
          <div className="flex items-center justify-between border-b px-5 py-4">
            <h2 className="font-display text-[15px] font-bold text-brand-navy">Firmalar</h2>
            <Link
              href="/companies"
              className="inline-flex items-center gap-1 text-sm font-medium text-brand-navy hover:underline"
            >
              Tümü <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          {recent.isLoading ? (
            <div className="space-y-3 p-5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : recent.data?.data.length ? (
            <ul className="divide-y">
              {recent.data.data.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/companies/${c.id}`}
                    className="flex items-center gap-3 px-5 py-3 hover:bg-muted/60"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-navy-50 text-brand-navy">
                      <Building2 className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.legalName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c.city} · VKN/TCKN {c.taxNumber}
                      </span>
                    </span>
                    <CompanyStatus active={c.isActive} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-5 py-12 text-center">
              <Building2 className="mx-auto size-10 text-brand-orange" aria-hidden />
              <p className="mt-3 font-medium text-brand-navy">Henüz firma eklenmedi</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Faturalama ve pazaryeri işlemleri için ilk firmanızı ekleyin.
              </p>
              <Button asChild variant="brand" className="mt-4">
                <Link href="/companies/new">Firma ekle</Link>
              </Button>
            </div>
          )}
        </section>

        <section className="saas-card lg:col-span-2">
          <div className="border-b px-5 py-4">
            <h2 className="font-display text-[15px] font-bold text-brand-navy">Modüller</h2>
            <p className="text-xs text-muted-foreground">Kullanıma açık modüller</p>
          </div>
          <ul className="divide-y">
            {modules.map(({ label, text, icon: Icon, href }) => (
              <li key={label}>
                <Link href={href} className="flex items-center gap-3 px-5 py-3.5 hover:bg-muted/60">
                  <span className="grid size-9 place-items-center rounded-lg bg-brand-orange-50 text-brand-orange-600">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{text}</span>
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    Açık
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
