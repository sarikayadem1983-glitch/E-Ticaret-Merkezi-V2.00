'use client';

import { Building2, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { OnboardingChecklist } from '@/components/dashboard/onboarding-checklist';
import { Portals } from '@/components/dashboard/portals';
import { SalesCard, SlaCard, StoresCard } from '@/components/dashboard/side-cards';
import { WorkList, type WorkFilter } from '@/components/dashboard/work-list';
import { MotionToggle, WaveBand } from '@/components/shell/wave-band';
import { Button } from '@/components/ui/button';
import {
  EXCEPTIONS_PER_PAGE,
  useClearRuleFlag,
  useCommandCenter,
  type Count,
} from '@/hooks/command-center';
import { useCompanySummary, useSession } from '@/hooks/queries';
import { ApiError, errorMessage } from '@/lib/api';
import { buildTasks, headline, packingText, type TaskKind } from '@/lib/command-center';
import { cn } from '@/lib/utils';

const DATE = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  day: 'numeric',
  month: 'long',
  weekday: 'long',
});
const TIME = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  hour: '2-digit',
  minute: '2-digit',
});

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const countText = (c: Count, format: (n: number) => string = String) =>
  c.state === 'ok' ? format(c.value) : c.state === 'loading' ? '…' : '—';

export default function DashboardPage() {
  const session = useSession();
  const user = session.data?.user;
  const permissions = user?.permissions ?? [];
  const now = useNow();
  const [filter, setFilter] = useState<WorkFilter>('');
  const [page, setPage] = useState(1);
  const summary = useCompanySummary();
  const { kpis, radar, exceptions, week, channels, counts } = useCommandCenter({
    companyId: session.data?.selectedCompanyId ?? null,
    canInvoice: permissions.includes('*') || permissions.includes('einvoice:manage'),
    exceptionPage: page,
  });
  const clearFlag = useClearRuleFlag();

  // Veri yokken (sayfa yüklenemedi) bulunulan sayfa korunur, geri dönülebilir.
  const pages = exceptions.data
    ? Math.max(1, Math.ceil(exceptions.data.meta.total / EXCEPTIONS_PER_PAGE))
    : page;
  // Son sayfanın son satırı kaldırılınca o sayfa boş kalır.
  if (exceptions.data && !exceptions.isPlaceholderData && page > pages) setPage(pages);

  const forbidden = (e: unknown) => e instanceof ApiError && e.status === 403;
  const noCompany = summary.data?.total === 0;
  const hasCompany =
    Boolean(session.data?.selectedCompanyId) || (summary.data?.total ?? 0) > 0;
  const firstName = user?.name.split(' ')[0];
  const r = radar.data;
  const stations: { kind: TaskKind; name: string; count: Count; text: string; sub: string }[] = [
    { kind: 'siparis' as const, name: 'Yeni sipariş', count: counts.newOrders, sub: 'Henüz işleme alınmadı' },
    { kind: 'paket' as const, name: 'Paketlenecek', count: counts.packing, sub: 'Paketleme kuyruğunda' },
    {
      kind: 'kargo' as const,
      name: 'Kargoya verilecek',
      count: counts.pendingShipment,
      sub: !r
        ? 'Henüz kargoya verilmedi'
        : r.overdue > 0
          ? `${r.overdue} tanesi gecikti`
          : r.under4h > 0
            ? `${r.under4h} tanesi 4 saat içinde`
            : '4 saat içinde süresi dolan yok',
    },
    { kind: 'fatura' as const, name: 'Faturası kesilecek', count: counts.invoices, sub: 'İptal edilenler hariç' },
    { kind: 'soru' as const, name: 'Yanıt bekleyen soru', count: counts.questions, sub: 'Pazaryerinden gelen' },
  ]
    .filter((s) => s.count.state !== 'hidden')
    .map((s) => ({ ...s, text: countText(s.count, s.kind === 'paket' ? packingText : String) }));

  const tasks = buildTasks({
    now,
    exceptions: exceptions.data?.data ?? [],
    pendingShipment: counts.pendingShipment.value,
    packing: counts.packing.value,
    newOrders: counts.newOrders.value,
    invoices: counts.invoices.value,
    questions: counts.questions.value,
    lowStock: counts.lowStock.value,
    outOfStock: counts.outOfStock.value,
    buyboxLost: counts.buyboxLost.value,
    integrationErrors: counts.integrationErrors.value,
  });
  const states = Object.values(counts).map((c) => c.state);

  const showShipping = () => {
    setFilter('kargo');
    document.getElementById('isler')?.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="flex flex-col gap-7">
      <WaveBand belt>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div className="min-w-0 flex-[1_1_320px]">
            <p className="mb-2 text-[15px] text-[#e2ebe6]">
              {DATE.format(now)}, {TIME.format(now)}
            </p>
            <h1 className="max-w-[18em] text-[30px] leading-[1.1] font-bold text-balance sm:text-[38px]">
              {noCompany && firstName ? `Hoş geldiniz, ${firstName}` : headline(r)}
            </h1>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {!noCompany && (
              <Button variant="brand" size="lg" onClick={showShipping}>
                Kargo işlerini göster
              </Button>
            )}
            <MotionToggle />
          </div>
        </div>
        {stations.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(min(180px,100%),1fr))] sm:gap-3">
            {stations.map((s) => (
              <button
                key={s.kind}
                type="button"
                aria-pressed={filter === s.kind}
                onClick={() => setFilter(filter === s.kind ? '' : s.kind)}
                className={cn(
                  'flex flex-col gap-0.5 rounded-xl border-2 bg-[var(--band-tile)] px-3 py-2.5 text-left text-white hover:bg-[var(--band-tile-hover)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#f97316] sm:px-4.5 sm:py-4',
                  filter === s.kind ? 'border-[#fdba74]' : 'border-transparent',
                )}
              >
                <span className="text-xs font-semibold sm:text-[15px]">{s.name}</span>
                <span className="num text-2xl leading-[1.1] font-bold sm:text-[44px]">{s.text}</span>
                <span className="text-xs text-[#e2ebe6] sm:text-sm">
                  {s.count.state === 'error' ? 'Sayı yüklenemedi' : s.sub}
                </span>
              </button>
            ))}
          </div>
        )}
      </WaveBand>

      <OnboardingChecklist
        hasUser={Boolean(user)}
        selectedCompanyId={session.data?.selectedCompanyId ?? null}
        companyTotal={summary.data?.total}
      />

      <div className="flex flex-wrap items-stretch gap-5">
        {noCompany ? (
          <section
            aria-label="Yapılacaklar"
            className="saas-card grid min-w-0 flex-[2_1_480px] place-items-center px-5 py-12 text-center"
          >
            <div>
              <Building2 className="mx-auto size-10 text-[#c2410c]" aria-hidden />
              <h2 className="mt-3 text-xl font-bold text-[var(--text-primary)]">Henüz firma eklenmedi</h2>
              <p className="mt-1 text-sm">Faturalama ve pazaryeri işlemleri için ilk firmanızı ekleyin.</p>
              <Button asChild variant="brand" size="lg" className="mt-4">
                <Link href="/companies/new">
                  <Plus className="size-4" aria-hidden />
                  Yeni firma
                </Link>
              </Button>
            </div>
          </section>
        ) : (
          <WorkList
            tasks={tasks}
            filter={filter}
            onFilter={setFilter}
            loading={exceptions.isLoading || states.includes('loading')}
            incomplete={
              (exceptions.isError && !forbidden(exceptions.error)) || states.includes('error')
            }
            page={page}
            pages={pages}
            onPage={setPage}
            paging={exceptions.isPlaceholderData}
            clearing={clearFlag.isPending ? clearFlag.variables : null}
            onClear={(id) =>
              clearFlag.mutate(id, {
                onSuccess: () => toast.success('Kural uyarısı kaldırıldı'),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          />
        )}
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-5">
          {kpis.data?.todaySales && (
            <SalesCard
              day={kpis.data.day}
              sales={kpis.data.todaySales}
              week={week.data}
              weekFailed={week.isError}
            />
          )}
          {!forbidden(radar.error) && <SlaCard radar={r} failed={radar.isError} />}
          {(kpis.data?.todaySales ||
            !!kpis.data?.integrationErrors ||
            (kpis.data?.lastOrderSyncAt !== undefined &&
              (kpis.data.lastOrderSyncAt !== null || hasCompany))) && (
            <StoresCard
              channels={kpis.data.todaySales ? channels.data : []}
              failed={channels.isError}
              errors={kpis.data.integrationErrors ?? 0}
              lastOrderSyncAt={kpis.data.lastOrderSyncAt}
              hasCompany={hasCompany}
              now={now}
            />
          )}
        </div>
      </div>

      <Portals
        access={{ permissions, manage: !!user?.canManageUsers }}
        badges={{ orders: counts.newOrders.value ?? 0, questions: counts.questions.value ?? 0 }}
      />
    </div>
  );
}
