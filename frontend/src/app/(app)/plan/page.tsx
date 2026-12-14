'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { PortalPurchase } from '@/components/portal-purchase';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useCancelSubscription,
  useCreateCheckout,
  usePlan,
  useSession,
  useSubscription,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import {
  buildCheckoutReturnUrl,
  clearCheckoutIdempotencyKey,
  formatKurusTry,
  getOrCreateCheckoutIdempotencyKey,
  isSafeCheckoutRedirectUrl,
  PAID_PLAN_OFFERS,
  type PaidPlanCode,
  SESSION_STATUS_LABELS,
  SUBSCRIPTION_STATUS_META,
} from '@/lib/billing';
import { usageRows } from '@/lib/plans';
import { cn } from '@/lib/utils';

function formatDateTr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

/**
 * SUB-01 / SUB-02 / SUB-03: store plan, usage limits, subscription lifecycle,
 * and self-service iyzico Hosted Checkout upgrade flow.
 */
function PlanPageContent() {
  const searchParams = useSearchParams();
  const session = useSession();
  const canManage = session.data?.user.canManageUsers === true;
  const plan = usePlan(canManage);
  const billing = useSubscription(canManage);
  const createCheckout = useCreateCheckout();
  const cancelSubscription = useCancelSubscription();

  const checkoutReturnNotice = searchParams.get('checkout') === 'return';
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<PaidPlanCode | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const checkoutInFlightRef = useRef(false);

  useEffect(() => {
    if (checkoutReturnNotice) {
      clearCheckoutIdempotencyKey();
    }
  }, [checkoutReturnNotice]);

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

  const provider = billing.data?.provider ?? 'none';
  const sub = billing.data?.subscription ?? null;
  const recentSessions = billing.data?.recentSessions ?? [];
  const checkoutEnabled = provider === 'iyzico' || provider === 'mock';
  const activePlanCode = plan.data?.plan ?? sub?.planCode ?? 'free';

  async function handleStartCheckout(planCode: PaidPlanCode) {
    if (checkoutInFlightRef.current) return;
    checkoutInFlightRef.current = true;
    setCheckoutError(null);
    setPendingPlan(planCode);
    let didRedirect = false;
    try {
      const returnUrl = buildCheckoutReturnUrl(
        typeof window !== 'undefined' ? window.location.origin : '',
      );
      const idempotencyKey = getOrCreateCheckoutIdempotencyKey(planCode);
      let result = await createCheckout.mutateAsync({
        planCode,
        idempotencyKey,
        returnUrl,
      });
      // If a previously cached key resolved to a terminal session (succeeded/failed/expired),
      // rotate the key once so the user gets a fresh pending checkout session.
      if (result.status !== 'pending') {
        clearCheckoutIdempotencyKey(planCode);
        const freshKey = getOrCreateCheckoutIdempotencyKey(planCode);
        result = await createCheckout.mutateAsync({
          planCode,
          idempotencyKey: freshKey,
          returnUrl,
        });
      }
      if (!isSafeCheckoutRedirectUrl(result.redirectUrl, result.provider)) {
        setCheckoutError('Ödeme yönlendirme adresi doğrulanamadı. Lütfen destek ile iletişime geçin.');
        return;
      }
      didRedirect = true;
      setRedirecting(true);
      window.location.assign(result.redirectUrl);
    } catch (err) {
      setRedirecting(false);
      setCheckoutError(errorMessage(err));
    } finally {
      if (!didRedirect) {
        checkoutInFlightRef.current = false;
        setPendingPlan(null);
      }
    }
  }

  async function handleConfirmCancel() {
    setCheckoutError(null);
    try {
      await cancelSubscription.mutateAsync();
      setConfirmCancel(false);
    } catch (err) {
      setCheckoutError(errorMessage(err));
    }
  }

  const statusMeta = sub ? SUBSCRIPTION_STATUS_META[sub.status] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paket ve Abonelik"
        description="Mağazanızın kullanım limitlerini takip edin, iyzico güvencesiyle paketinizi yükseltin veya aboneliğinizi yönetin."
      />

      {checkoutReturnNotice && (
        <Alert>
          <CheckCircle2 className="size-4 text-emerald-700" aria-hidden />
          <AlertDescription>
            Ödeme ekranından dönüş alındı. Ödemeniz iyzico tarafından onaylandığında paketiniz
            otomatik olarak güncellenir.
          </AlertDescription>
        </Alert>
      )}

      {checkoutError && (
        <Alert variant="destructive">
          <AlertDescription>{checkoutError}</AlertDescription>
        </Alert>
      )}

      {/* Outside the plan branch: a store with nothing open cannot load its plan. */}
      <PortalPurchase />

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
        <>
          <div className="grid gap-6 lg:grid-cols-3">
            {/* Usage card */}
            <div className="space-y-4 rounded-xl border bg-card p-4 shadow-xs sm:p-6 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-lg font-semibold text-brand-navy">{plan.data.name} paketi</p>
                {statusMeta && (
                  <Badge
                    variant={
                      statusMeta.tone === 'danger'
                        ? 'destructive'
                        : statusMeta.tone === 'ok'
                          ? 'default'
                          : 'secondary'
                    }
                  >
                    {statusMeta.label}
                  </Badge>
                )}
              </div>

              {usageRows(plan.data.limits, plan.data.usage).some((r) => r.full) && (
                <Alert variant="destructive">
                  <AlertDescription>
                    Dolan limitlerde yeni kayıt eklenemez. Mevcut kayıtlarınız etkilenmez; aşağıdan
                    üst pakete geçerek limitlerinizi hemen artırabilirsiniz.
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
                          className={cn(
                            'h-full rounded-full',
                            r.full ? 'bg-destructive' : 'bg-brand-orange',
                          )}
                          style={{ width: `${r.percent}%` }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* Subscription lifecycle card */}
            <div className="flex flex-col justify-between space-y-4 rounded-xl border bg-card p-4 shadow-xs sm:p-6">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-brand-navy">
                  <ShieldCheck className="size-5 text-brand-orange" aria-hidden />
                  <h2 className="text-base font-semibold">Abonelik Durumu</h2>
                </div>
                {billing.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : billing.isError ? (
                  <Alert variant="destructive">
                    <AlertDescription>{errorMessage(billing.error)}</AlertDescription>
                  </Alert>
                ) : sub ? (
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Dönem bitişi</dt>
                      <dd className="font-medium">{formatDateTr(sub.currentPeriodEnd)}</dd>
                    </div>
                    {sub.trialEndsAt && sub.status === 'trialing' && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Deneme bitişi</dt>
                        <dd className="font-medium">{formatDateTr(sub.trialEndsAt)}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Ödeme altyapısı</dt>
                      <dd className="font-medium uppercase">
                        {provider === 'none' ? 'Pasif' : provider}
                      </dd>
                    </div>
                    {sub.cancelAtPeriodEnd && (
                      <Alert>
                        <AlertDescription>
                          Aboneliğiniz dönem sonunda ({formatDateTr(sub.currentPeriodEnd)}) iptal
                          edilecek şekilde planlandı.
                        </AlertDescription>
                      </Alert>
                    )}
                    {sub.status === 'past_due' && (
                      <Alert variant="destructive">
                        <AlertDescription>
                          Son ödeme alınamadı ({sub.failedPaymentCount}. deneme). Kesinti yaşamamak
                          için paketinizi yenileyin.
                        </AlertDescription>
                      </Alert>
                    )}
                  </dl>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Henüz aktif bir ücretli aboneliğiniz bulunmuyor. Aşağıdan paketinizi seçip
                    iyzico ile hemen başlatabilirsiniz.
                  </p>
                )}
              </div>

              {sub && sub.status !== 'cancelled' && !sub.cancelAtPeriodEnd && (
                <div className="border-t pt-4">
                  {!confirmCancel ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => setConfirmCancel(true)}
                    >
                      Dönem Sonunda İptal Et
                    </Button>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground">
                        Aboneliğiniz mevcut dönem sonuna kadar aktif kalır, sonrasında yenilenmez.
                        Onaylıyor musunuz?
                      </p>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="flex-1"
                          disabled={cancelSubscription.isPending}
                          onClick={handleConfirmCancel}
                        >
                          {cancelSubscription.isPending ? 'İptal ediliyor…' : 'Evet, İptal Et'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={cancelSubscription.isPending}
                          onClick={() => setConfirmCancel(false)}
                        >
                          Vazgeç
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Self-service iyzico upgrade plans */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-brand-navy">Ücretli Paketler</h2>
                <p className="text-sm text-muted-foreground">
                  Kart bilgileriniz sunucularımızda saklanmaz; ödemeler iyzico 3D Secure sayfasında
                  güvenle tamamlanır.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-brand-navy">
                <CreditCard className="size-3.5 text-brand-orange" aria-hidden />
                iyzico Güvenli Ödeme
              </span>
            </div>

            {!billing.isLoading && !billing.isError && !checkoutEnabled && (
              <Alert>
                <AlertDescription>
                  Online ödeme altyapısı şu anda bu ortamda aktif değil. Canlı ödeme için iyzico
                  yapılandırması tamamlandığında paket yükseltme butonları otomatik aktif olur.
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-4 md:grid-cols-3">
              {PAID_PLAN_OFFERS.map((offer) => {
                const isCurrent = activePlanCode === offer.code;
                const isBusy = pendingPlan === offer.code && (createCheckout.isPending || redirecting);
                return (
                  <div
                    key={offer.code}
                    className={cn(
                      'flex flex-col justify-between rounded-xl border bg-card p-5 shadow-xs',
                      offer.recommended && 'border-brand-orange ring-1 ring-brand-orange/30',
                    )}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-brand-navy">{offer.name}</h3>
                        {isCurrent ? (
                          <Badge variant="default">Mevcut Paket</Badge>
                        ) : offer.recommended ? (
                          <Badge className="bg-brand-orange text-brand-navy hover:bg-brand-orange">
                            Önerilen
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-2xl font-extrabold tabular-nums text-brand-navy">
                        {formatKurusTry(offer.priceKurus)}
                        <span className="text-xs font-medium text-muted-foreground"> / 30 gün</span>
                      </p>
                      <p className="text-sm text-muted-foreground">{offer.summary}</p>
                      <ul className="space-y-1.5 pt-1 text-sm text-foreground">
                        {offer.highlights.map((h) => (
                          <li key={h} className="flex items-center gap-2">
                            <span className="size-1.5 rounded-full bg-brand-orange" aria-hidden />
                            {h}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-5">
                      <Button
                        type="button"
                        className={cn(
                          'w-full',
                          offer.recommended &&
                            !isCurrent &&
                            'bg-brand-orange font-semibold text-brand-navy hover:bg-brand-orange-600',
                        )}
                        variant={offer.recommended && !isCurrent ? 'default' : 'outline'}
                        disabled={!checkoutEnabled || createCheckout.isPending || redirecting}
                        onClick={() => handleStartCheckout(offer.code)}
                      >
                        {isBusy
                          ? 'iyzico sayfasına yönlendiriliyor…'
                          : isCurrent
                            ? 'Dönemi Uzat (iyzico)'
                            : 'iyzico ile Ödemeye Geç'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Recent checkout sessions */}
          {recentSessions.length > 0 && (
            <section className="space-y-3 rounded-xl border bg-card p-4 shadow-xs sm:p-6">
              <h2 className="text-base font-semibold text-brand-navy">Son Ödeme Oturumları</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Tarih</th>
                      <th className="py-2 pr-4 font-medium">Paket</th>
                      <th className="py-2 pr-4 font-medium">Tutar</th>
                      <th className="py-2 pr-4 font-medium">Sağlayıcı</th>
                      <th className="py-2 font-medium">Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentSessions.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="py-2.5 pr-4 whitespace-nowrap">{formatDateTr(s.createdAt)}</td>
                        <td className="py-2.5 pr-4 font-medium uppercase">
                          {s.planCode === 'portals' ? 'Portal' : s.planCode}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {formatKurusTry(s.amountKurus)}
                        </td>
                        <td className="py-2.5 pr-4 uppercase">{s.provider}</td>
                        <td className="py-2.5">{SESSION_STATUS_LABELS[s.status] ?? s.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default function PlanPage() {
  return (
    <Suspense>
      <PlanPageContent />
    </Suspense>
  );
}
