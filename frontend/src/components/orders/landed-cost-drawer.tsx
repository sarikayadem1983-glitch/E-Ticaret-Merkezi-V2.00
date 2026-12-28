'use client';

import { useQuery } from '@tanstack/react-query';
import { MissingCostNotice } from '@/components/profit/missing-cost-notice';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount, formatPercent } from '@/lib/money';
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
  unlinkedItems?: number;
  commissionEstimated: boolean;
}

/** Cost lines of one order, in the order the seller reads them. Costs print as negatives. */
export function costLines(c: OrderCost): { label: string; value: string }[] {
  const neg = (v: string) => (Number(v) === 0 ? v : `-${v}`);
  return [
    { label: 'Brüt satış', value: c.grossRevenue },
    { label: 'İade edilen tutar', value: neg(c.returnedRevenue) },
    { label: 'Sipariş indirimi', value: neg(c.orderDiscount) },
    { label: 'Ürün maliyeti', value: neg(c.productCost) },
    { label: 'Pazaryeri komisyonu', value: neg(c.commissionCost) },
    { label: 'Kargo', value: neg(c.shippingCost) },
    { label: 'İade maliyeti', value: neg(c.returnCost) },
    { label: 'Diğer giderler', value: neg(c.otherCost) },
  ];
}

export function LandedCostDrawer({
  orderId,
  orderNo,
  companyId,
  onClose,
}: {
  orderId: string | null;
  orderNo: string | null;
  companyId?: string;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['profit', 'order', orderId],
    queryFn: () => bff<{ data: OrderCost }>(`profit/orders/${orderId}`),
    enabled: !!orderId,
  });
  const c = q.data?.data;
  const incomplete = c ? c.missingCostItems > 0 || (c.unlinkedItems ?? 0) > 0 : false;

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
                  <dt className="flex items-center gap-1.5">
                    <span>Net kâr ({formatPercent(c.marginPct)})</span>
                    {incomplete && (
                      <span className="rounded bg-[var(--warn-amber-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--warn-amber-text)]">
                        eksik veriyle
                      </span>
                    )}
                  </dt>
                  <dd
                    className={`num tabular-nums ${
                      Number(c.netProfit) < 0
                        ? 'text-[var(--danger-red-dark)]'
                        : incomplete
                          ? 'text-[var(--warn-amber-text)]'
                          : 'text-[var(--finance-green-dark)]'
                    }`}
                  >
                    {formatAmount(c.netProfit, c.currency)}
                  </dd>
                </div>
              </dl>
              <MissingCostNotice
                missingCostItems={c.missingCostItems}
                unlinkedItems={c.unlinkedItems ?? 0}
                companyId={companyId}
                className="mt-4"
              />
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
