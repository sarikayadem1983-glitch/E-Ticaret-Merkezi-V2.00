'use client';

import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { usePlan, useSession } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import { usageRows } from '@/lib/plans';
import { cn } from '@/lib/utils';

/** SUB-01: the store's plan, its limits and current usage (read-only). */
export default function PlanPage() {
  const session = useSession();
  const canManage = session.data?.user.canManageUsers === true;
  const plan = usePlan(canManage);

  if (session.isSuccess && !canManage) {
    return (
      <>
        <PageHeader title="Paket" />
        <Alert>
          <AlertDescription>Bu sayfayı görme yetkiniz yok.</AlertDescription>
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Paket"
        description="Mağazanızın paketi ve kullanım durumu. Paket değişikliği için bizimle iletişime geçin."
      />
      {session.isError || plan.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(session.error ?? plan.error)}</AlertDescription>
        </Alert>
      ) : !plan.data ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border bg-card p-4 shadow-xs sm:p-6">
          <p className="text-lg font-semibold text-brand-navy">{plan.data.name} paketi</p>
          {usageRows(plan.data.limits, plan.data.usage).some((r) => r.full) && (
            <Alert variant="destructive">
              <AlertDescription>
                Dolan limitlerde yeni kayıt eklenemez. Mevcut kayıtlarınız etkilenmez; paketi
                yükseltmek için bizimle iletişime geçin.
              </AlertDescription>
            </Alert>
          )}
          <ul className="space-y-4">
            {usageRows(plan.data.limits, plan.data.usage).map((r) => (
              <li key={r.key} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{r.label}</span>
                  <span className={cn('tabular-nums', r.full && 'font-semibold text-destructive')}>
                    {r.limit === null ? `${r.used} · sınırsız` : `${r.used} / ${r.limit}`}
                  </span>
                </div>
                {r.percent !== null && (
                  <div
                    className="h-2 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`${r.label} kullanımı`}
                    aria-valuenow={r.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={cn('h-full rounded-full', r.full ? 'bg-destructive' : 'bg-brand-orange')}
                      style={{ width: `${r.percent}%` }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
