'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useCreateReturn, useDecideReturn, useOrderReturns } from '@/hooks/returns';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/orders';
import {
  canOpenReturn,
  type OrderReturn,
  RETURN_REASON_LABEL,
  RETURN_REASONS,
  RETURN_STATUS_LABEL,
  type ReturnReason,
  remainingByLine,
} from '@/lib/returns';
import type { OrderDetail } from '@/lib/types';
import { cn } from '@/lib/utils';

const STATUS_STYLE: Record<OrderReturn['status'], string> = {
  requested: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  rejected: 'bg-slate-50 text-slate-700 ring-slate-200',
};

/**
 * SHP-01: returns of one order. Marketplace orders with a synced account get their
 * returns from the marketplace (INT-TY-03b); the section then only explains that.
 */
export function ReturnsSection({
  order,
  canWrite,
  canStock,
}: {
  order: OrderDetail;
  canWrite: boolean;
  canStock: boolean;
}) {
  const returns = useOrderReturns(order.id);
  const [open, setOpen] = useState(false);
  const marketplace = order.channelAccountId !== null;
  const remaining = remainingByLine(order.items, returns.data ?? []);
  const anyLeft = [...remaining.values()].some((n) => n > 0);
  const canCreate = canWrite && canOpenReturn(order) && anyLeft;

  return (
    <section aria-label="İadeler" className="rounded-2xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="text-sm font-medium text-brand-navy">İadeler</h2>
        {canCreate && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            İade talebi aç
          </Button>
        )}
      </div>
      <div className="space-y-3 p-4">
        {marketplace && (
          <p className="text-sm text-muted-foreground">
            Bu siparişin iadeleri pazaryerinden gelir ve stoğa otomatik döner.
          </p>
        )}
        {returns.isLoading && <Skeleton className="h-16 w-full" />}
        {returns.isError && (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(returns.error)}</AlertDescription>
          </Alert>
        )}
        {returns.data?.length === 0 && !marketplace && (
          <p className="text-sm text-muted-foreground">Bu siparişte iade yok.</p>
        )}
        {returns.data?.map((r) => (
          <ReturnCard key={r.id} orderId={order.id} ret={r} canWrite={canWrite} canStock={canStock} />
        ))}
      </div>
      {open && (
        <CreateReturnDialog order={order} remaining={remaining} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}

function ReturnCard({
  orderId,
  ret,
  canWrite,
  canStock,
}: {
  orderId: string;
  ret: OrderReturn;
  canWrite: boolean;
  canStock: boolean;
}) {
  const decide = useDecideReturn(orderId);
  const [restock, setRestock] = useState(canStock);
  const run = (action: 'approve' | 'reject') =>
    decide.mutate(
      action === 'approve' ? { id: ret.id, action, restock } : { id: ret.id, action },
      {
        onSuccess: () => toast.success(action === 'approve' ? 'İade onaylandı' : 'İade reddedildi'),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1',
            STATUS_STYLE[ret.status],
          )}
        >
          {RETURN_STATUS_LABEL[ret.status]}
        </span>
        <span className="font-medium">{RETURN_REASON_LABEL[ret.reason]}</span>
        <span className="text-muted-foreground">{formatDateTime(ret.createdAt)}</span>
      </div>
      {ret.note && <p className="mt-1 text-muted-foreground">{ret.note}</p>}
      <ul className="mt-2 space-y-0.5">
        {ret.items.map((i) => (
          <li key={i.id} className="flex flex-wrap justify-between gap-2">
            <span>
              {i.name} <span className="text-muted-foreground">({i.sku})</span>
            </span>
            <span className="tabular-nums">
              {i.quantity} adet
              {ret.status === 'approved' && ret.restock && ` · stoğa dönen ${i.restockedQuantity}`}
            </span>
          </li>
        ))}
      </ul>
      {ret.status === 'approved' && ret.restock === false && (
        <p className="mt-1 text-muted-foreground">Stoğa alınmadı.</p>
      )}
      {ret.decisionNote && <p className="mt-1 text-muted-foreground">Karar notu: {ret.decisionNote}</p>}
      {ret.status === 'requested' && canWrite && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <Checkbox
              checked={restock}
              disabled={!canStock}
              onCheckedChange={(v) => setRestock(v === true)}
            />
            Ürünleri stoğa geri al
          </label>
          <Button size="sm" disabled={decide.isPending} onClick={() => run('approve')}>
            Onayla
          </Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => run('reject')}>
            Reddet
          </Button>
        </div>
      )}
    </div>
  );
}

function CreateReturnDialog({
  order,
  remaining,
  onClose,
}: {
  order: OrderDetail;
  remaining: Map<string, number>;
  onClose: () => void;
}) {
  const create = useCreateReturn(order.id);
  const [reason, setReason] = useState<ReturnReason>('damaged');
  const [note, setNote] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const items = order.items
    .map((l) => ({ orderItemId: l.id, quantity: Number(qty[l.id] ?? 0) }))
    .filter((i) => Number.isInteger(i.quantity) && i.quantity > 0);
  const invalid = order.items.some((l) => {
    const n = Number(qty[l.id] ?? 0);
    return !Number.isInteger(n) || n < 0 || n > (remaining.get(l.id) ?? 0);
  });

  const submit = () =>
    create.mutate(
      { reason, note: note.trim() || undefined, items },
      {
        onSuccess: () => {
          toast.success('İade talebi açıldı');
          onClose();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>İade talebi</DialogTitle>
          <DialogDescription>
            Talep stoğa dokunmaz. Ürünler onayda, istenirse stoğa geri alınır.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="return-reason">Neden</Label>
            <Select value={reason} onValueChange={(v) => setReason(v as ReturnReason)}>
              <SelectTrigger id="return-reason" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RETURN_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {RETURN_REASON_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">İade adedi</legend>
            {order.items.map((l) => {
              const left = remaining.get(l.id) ?? 0;
              return (
                <div key={l.id} className="flex items-center justify-between gap-3 text-sm">
                  <Label htmlFor={`qty-${l.id}`} className="font-normal">
                    {l.name} <span className="text-muted-foreground">({l.sku}) · en çok {left}</span>
                  </Label>
                  <Input
                    id={`qty-${l.id}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={left}
                    disabled={left === 0}
                    className="w-20"
                    value={qty[l.id] ?? ''}
                    onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                  />
                </div>
              );
            })}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="return-note">Not</Label>
            <Textarea
              id="return-note"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Vazgeç
          </Button>
          <Button disabled={create.isPending || invalid || items.length === 0} onClick={submit}>
            Talebi aç
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
