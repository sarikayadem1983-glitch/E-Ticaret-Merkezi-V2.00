'use client';

import { useQuery } from '@tanstack/react-query';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount } from '@/lib/money';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

export interface OrderCost {
  currency: string;
  excluded: boolean;
  units: number;
  grossRevenue: string;
  returnedRevenue: string;
  orderDiscount: string;
  netRevenue: string;
  productCost: string;
  commissionCost: string;
  shippingCost: string;
  returnCost: string;
  otherCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  commissionEstimated: boolean;
}

/** Cost lines of one order, in the order the seller reads them. Costs print as negatives. */
export function costLines(c: OrderCost): { label: string; value: string }[] {
  const neg = (v: string) => (Number(v) === 0 ? v : `-${v}`);
  return [
    { label: 'Brüt satış', value: c.grossRevenue },
    { label: 'İade edilen tutar', value: neg(c.returnedRevenue) },
    { label: 'Sipariş indirimi', value: neg(c.orderDiscount) },
    { label: 'Ürün maliyeti (COGS)', value: neg(c.productCost) },
    { label: 'Pazaryeri komisyonu', value: neg(c.commissionCost) },
    { label: 'Kargo', value: neg(c.shippingCost) },
    { label: 'İade maliyeti', value: neg(c.returnCost) },
    { label: 'Diğer giderler', value: neg(c.otherCost) },
  ];
}

export function LandedCostDrawer({
  orderId,
  orderNo,
  onClose,
}: {
  orderId: string | null;
  orderNo: string | null;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['profit', 'order', orderId],
    queryFn: () => bff<{ data: OrderCost }>(`profit/orders/${orderId}`),
    enabled: !!orderId,
  });
  const c = q.data?.data;

  return (
    <Sheet open={!!orderId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="drawer-panel w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Maliyet dökümü</SheetTitle>
          <SheetDescription>
            {orderNo ? `Sipariş ${orderNo}` : 'Sipariş'} · gerçek maliyet (True
            Landed Cost)
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          {q.isPending ? (
            <p role="status" className="text-sm text-[var(--text-muted)]">
              Hesaplanıyor…
            </p>
          ) : q.isError ? (
            <p role="alert" className="text-sm text-[var(--danger-red-dark)]">
              {errorMessage(q.error)}
            </p>
          ) : c?.excluded ? (
            <p className="text-sm text-[var(--text-muted)]">
              İptal veya tedarik edilemeyen sipariş kâr hesabına girmez.
            </p>
          ) : c ? (
            <>
              <dl className="space-y-2 text-sm">
                {costLines(c).map((l) => (
                  <div key={l.label} className="flex justify-between">
                    <dt className="text-[var(--text-body)]">{l.label}</dt>
                    <dd
                      className={`num tabular-nums ${l.value.startsWith('-') ? 'text-[var(--danger-red-dark)]' : ''}`}
                    >
                      {formatAmount(l.value, c.currency)}
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-[var(--border-default)] pt-2 font-semibold">
                  <dt>Net kâr (%{c.marginPct})</dt>
                  <dd
                    className={`num tabular-nums ${Number(c.netProfit) < 0 ? 'text-[var(--danger-red-dark)]' : 'text-[var(--finance-green-dark)]'}`}
                  >
                    {formatAmount(c.netProfit, c.currency)}
                  </dd>
                </div>
              </dl>
              {c.missingCostItems > 0 && (
                <p className="mt-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
                  {c.missingCostItems} üründe alış maliyeti girilmemiş; ürün
                  maliyeti eksik hesaplandı, gerçek kâr daha düşük olabilir.
                </p>
              )}
              {c.commissionEstimated && (
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  Komisyon, hakediş gelene kadar profil/kategori oranından
                  tahmin edilir.
                </p>
              )}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
