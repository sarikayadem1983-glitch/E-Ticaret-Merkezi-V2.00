'use client';

import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type PurchaseOrder, usePurchasingAction } from '@/hooks/purchasing';
import { errorMessage } from '@/lib/api';

const STATUS: Record<PurchaseOrder['status'], string> = {
  ordered: 'Sipariş verildi',
  partially_received: 'Kısmen geldi',
  received: 'Tamamlandı',
  cancelled: 'İptal',
};

export function OrderCard({ order }: { order: PurchaseOrder }) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  // One key per receipt: a retry after a lost response never adds stock twice.
  const [receiptKey, setReceiptKey] = useState(() => crypto.randomUUID());
  const action = usePurchasingAction();
  const open = order.status === 'ordered' || order.status === 'partially_received';
  const entries = order.lines
    .map((l) => ({ lineId: l.id, quantity: Number(amounts[l.id] || 0), left: l.quantity - l.receivedQuantity }))
    .filter((e) => e.quantity !== 0);
  const valid =
    entries.length > 0 &&
    entries.every((e) => Number.isInteger(e.quantity) && e.quantity > 0 && e.quantity <= e.left);
  const reset = () => {
    setAmounts({});
    setReceiptKey(crypto.randomUUID());
  };

  return (
    <article className="rounded-lg border bg-card p-4">
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">
          #{order.number} · {order.supplierName}
        </h3>
        <Badge variant="outline">{STATUS[order.status]}</Badge>
        <time className="text-xs text-muted-foreground" dateTime={order.createdAt}>
          {new Date(order.createdAt).toLocaleDateString('tr-TR')}
        </time>
      </header>
      {action.error && (
        <Alert variant="destructive" className="mb-2">
          <AlertDescription>{errorMessage(action.error)}</AlertDescription>
        </Alert>
      )}
      <ul className="divide-y text-sm">
        {order.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1">
              {l.productName} ({l.sku}): {l.receivedQuantity}/{l.quantity}
              {l.unitCost && ` · ${l.unitCost} TL`}
            </span>
            {open && l.receivedQuantity < l.quantity && (
              <Input
                className="w-28"
                inputMode="numeric"
                aria-label={`${l.sku} gelen adet`}
                placeholder="Gelen adet"
                value={amounts[l.id] ?? ''}
                onChange={(e) => {
                  setAmounts({ ...amounts, [l.id]: e.target.value });
                  setReceiptKey(crypto.randomUUID());
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-3 flex gap-2">
          <Button
            variant="brand"
            size="sm"
            disabled={!valid || action.isPending}
            onClick={() =>
              action.mutate(
                {
                  path: `orders/${order.id}/receipts`,
                  body: { receiptKey, lines: entries.map(({ lineId, quantity }) => ({ lineId, quantity })) },
                },
                { onSuccess: reset },
              )
            }
          >
            Mal kabul
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={action.isPending}
            onClick={() => action.mutate({ path: `orders/${order.id}/cancel` })}
          >
            Kalanı iptal et
          </Button>
        </div>
      )}
    </article>
  );
}
