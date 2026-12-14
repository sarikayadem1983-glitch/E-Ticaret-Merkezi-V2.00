'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { bff, errorMessage } from '@/lib/api';
import { buildCheckoutReturnUrl, formatKurusTry } from '@/lib/billing';

interface Portal {
  module: string;
  label: string;
  priceKurus: number;
  needsPanel: boolean;
  open: boolean;
  periodEnd: string | null;
  blocked: 'closed_by_admin' | 'open' | null;
}
interface Portals {
  testPayments: boolean;
  portals: Portal[];
}

const day = (iso: string) => new Date(iso).toLocaleDateString('tr-TR');

/** OPS-04: buy portals one by one. Test payments only; no money moves. */
export function PortalPurchase() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['billing', 'portals'],
    queryFn: () => bff<{ data: Portals }>('billing/portals'),
    select: (r) => r.data,
  });
  const [picked, setPicked] = useState<string[]>([]);

  const buy = useMutation({
    mutationFn: async (modules: string[]) => {
      const session = await bff<{ data: { sessionId: string } }>('billing/portals/checkout', {
        method: 'POST',
        body: {
          modules,
          idempotencyKey: `portal_${crypto.randomUUID().replace(/-/g, '')}`,
          returnUrl: buildCheckoutReturnUrl(window.location.origin),
        },
      });
      await bff('billing/portals/test-payment', {
        method: 'POST',
        body: { sessionId: session.data.sessionId },
      });
    },
    onSuccess: () => setPicked([]),
    // Products and menus depend on the open portals.
    onSettled: () => qc.invalidateQueries(),
  });

  const data = query.data;
  if (query.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(query.error)}</AlertDescription>
      </Alert>
    );
  }
  if (!data) return null;
  const forSale = data.portals.filter((p) => p.blocked === null);
  const chosen = forSale.filter((p) => picked.includes(p.module));
  const total = chosen.reduce((sum, p) => sum + p.priceKurus, 0);

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-xs sm:p-6">
      <h2 className="text-base font-semibold text-brand-navy">Portallar</h2>
      {data.testPayments && (
        <p className="text-sm text-muted-foreground">
          Test ödemesi: gerçek para çekilmez, fiyatlar geçicidir.
        </p>
      )}
      <ul className="space-y-2 text-sm">
        {data.portals.map((p) => (
          <li key={p.module}>
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="checkbox"
                disabled={p.blocked !== null || !data.testPayments}
                checked={p.blocked === null && picked.includes(p.module)}
                onChange={(e) =>
                  setPicked((now) =>
                    e.target.checked ? [...now, p.module] : now.filter((m) => m !== p.module),
                  )
                }
              />
              <span className="font-medium">{p.label}</span>
              <span className="tabular-nums">{formatKurusTry(p.priceKurus)} / 30 gün</span>
              <span className="text-muted-foreground">
                {p.blocked === 'closed_by_admin'
                  ? 'Yönetici kapattı'
                  : p.open
                    ? p.periodEnd
                      ? `Açık, ${day(p.periodEnd)} tarihine kadar`
                      : 'Açık'
                    : p.needsPanel
                      ? 'Kapalı (Panel gerekir)'
                      : 'Kapalı'}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {buy.error && (
        <Alert>
          <AlertDescription>{errorMessage(buy.error)}</AlertDescription>
        </Alert>
      )}
      {data.testPayments && forSale.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            onClick={() => setPicked(forSale.map((p) => p.module))}
            disabled={buy.isPending}
          >
            Tümünü seç
          </Button>
          <Button
            onClick={() => buy.mutate(chosen.map((p) => p.module))}
            disabled={chosen.length === 0 || buy.isPending}
          >
            Test ödemesi yap ({formatKurusTry(total)})
          </Button>
        </div>
      )}
    </section>
  );
}
