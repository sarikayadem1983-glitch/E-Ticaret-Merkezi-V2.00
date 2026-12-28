'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import Link from 'next/link';
import { useChannelAccounts, usePlan } from '@/hooks/queries';
import { bff } from '@/lib/api';
import type { Page, Product } from '@/lib/types';
import { cn } from '@/lib/utils';

interface OnboardingChecklistProps {
  hasUser: boolean;
  selectedCompanyId: string | null;
  companyTotal: number | undefined;
}

/**
 * Dashboard getting-started checklist. Completion state comes from existing
 * lightweight queries (`companies/summary`, cached `plan`, and fallback single-row
 * queries when `/plan` is unavailable). Hides once the trackable setup steps finish.
 */
export function OnboardingChecklist({
  hasUser,
  selectedCompanyId,
  companyTotal,
}: OnboardingChecklistProps) {
  const plan = usePlan(hasUser);
  const planUsage = plan.data?.usage;

  const hasCompany =
    companyTotal !== undefined
      ? companyTotal > 0
      : planUsage?.companies !== null && planUsage?.companies !== undefined
        ? planUsage.companies > 0
        : undefined;

  const needFallback = plan.isError && hasCompany === true;

  const fallbackAccounts = useChannelAccounts(
    needFallback && selectedCompanyId ? selectedCompanyId : '',
  );
  const fallbackProducts = useQuery({
    queryKey: ['onboarding', 'products-exists', selectedCompanyId ?? ''],
    queryFn: () => {
      const q = new URLSearchParams({ page: '1', per_page: '1' });
      if (selectedCompanyId) q.set('company_id', selectedCompanyId);
      return bff<Page<Product>>(`products?${q}`);
    },
    enabled: needFallback,
    retry: false,
    staleTime: 60_000,
  });

  const hasChannel =
    hasCompany === false
      ? false
      : planUsage?.channelAccounts !== null && planUsage?.channelAccounts !== undefined
        ? planUsage.channelAccounts > 0
        : needFallback && selectedCompanyId && fallbackAccounts.data !== undefined
          ? fallbackAccounts.data.length > 0
          : undefined;

  const hasProduct =
    hasCompany === false
      ? false
      : planUsage?.products !== null && planUsage?.products !== undefined
        ? planUsage.products > 0
        : needFallback && fallbackProducts.data !== undefined
          ? fallbackProducts.data.meta.total > 0
          : undefined;

  // Wait until lightweight setup queries have settled so the card does not flash.
  if (hasCompany === undefined) return null;
  if (hasCompany && plan.isPending) return null;
  if (needFallback && selectedCompanyId && fallbackAccounts.isPending) return null;
  if (needFallback && fallbackProducts.isPending) return null;
  if (hasCompany && hasChannel !== false && hasProduct === true) return null;

  const integrationsHref = selectedCompanyId
    ? `/companies/${selectedCompanyId}/integrations`
    : '/integrations';

  const steps: {
    key: string;
    label: string;
    description: string;
    href: string;
    done: boolean | null;
  }[] = [
    {
      key: 'company',
      label: 'Firma ekle',
      description: 'İşletme ve fatura bilgilerinizi tanımlayın',
      href: '/companies/new',
      done: hasCompany,
    },
    {
      key: 'channel',
      label: 'Pazaryeri bağla',
      description: 'Trendyol, Hepsiburada, N11 veya Amazon hesabınızı ekleyin',
      href: integrationsHref,
      done: hasChannel ?? null,
    },
    {
      key: 'product',
      label: 'Ürün ekle veya içe aktar',
      description: 'Kataloğunuzu tek tek ya da toplu dosyayla oluşturun',
      href: '/products/import',
      done: hasProduct ?? null,
    },
    {
      key: 'cost',
      label: 'Alış maliyeti gir',
      description: 'Gerçek kâr hesabı için ürün detayından alış maliyetini girin',
      href: '/products',
      // No cheap query on dashboard for per-variant cost coverage: show as link only.
      done: null,
    },
  ];

  return (
    <section
      aria-label="Başlangıç listesi"
      className="saas-card overflow-hidden p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-[var(--text-primary)]">
          Başlangıç listesi
        </h2>
        <p className="text-xs text-[var(--text-muted)]">
          Temel kurulumu tamamlayın
        </p>
      </div>
      <ol className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step) => (
          <li key={step.key}>
            <Link
              href={step.href}
              className={cn(
                'flex h-full items-start gap-2.5 rounded-xl border p-3 transition-colors hover:border-brand-orange/60 hover:bg-[var(--bg-canvas)]',
                step.done === true && 'border-emerald-200 bg-emerald-50/50',
              )}
            >
              {step.done === true ? (
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0 text-emerald-600"
                  aria-label="Tamamlandı"
                />
              ) : step.done === false ? (
                <Circle
                  className="mt-0.5 size-4 shrink-0 text-slate-400"
                  aria-label="Tamamlanmadı"
                />
              ) : (
                <ArrowRight
                  className="mt-0.5 size-4 shrink-0 text-brand-orange"
                  aria-hidden
                />
              )}
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    'block text-sm font-semibold text-[var(--text-primary)]',
                    step.done === true && 'line-through opacity-75',
                  )}
                >
                  {step.label}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                  {step.description}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
