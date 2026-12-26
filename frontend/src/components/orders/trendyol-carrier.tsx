'use client';

import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { InfoCard } from '@/components/orders/info-card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useChangeChannelCarrier, useClearSuggestedCarrier } from '@/hooks/orders';
import { errorMessage } from '@/lib/api';
import {
  isTrendyolCarrierCode,
  TRENDYOL_CARRIERS,
  type TrendyolCarrierCode,
  trendyolCarrierCode,
  trendyolCarrierLabel,
} from '@/lib/trendyol-carriers';
import type { Order } from '@/lib/types';

const ALLOWED_STATUSES: readonly Order['status'][] = ['created', 'picking'];

/**
 * Manual cargo provider change for a single Trendyol order (created/picking only).
 * Every change requires explicit user confirmation; local cargoProvider and trackingNo
 * update only on the next order pull.
 */
export function TrendyolCarrierSection({
  order,
  canWrite,
}: {
  order: Order;
  canWrite: boolean;
}) {
  const change = useChangeChannelCarrier(order.id);
  const clear = useClearSuggestedCarrier(order.id);
  const [picked, setPicked] = useState<TrendyolCarrierCode | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** Sent, but the order still shows the old carrier until the next pull. */
  const [sent, setSent] = useState<{ carrier: TrendyolCarrierCode; from: string | null } | null>(null);

  if (
    !canWrite ||
    order.channel !== 'trendyol' ||
    !ALLOWED_STATUSES.includes(order.status)
  ) {
    return null;
  }

  const suggested = isTrendyolCarrierCode(order.suggestedCarrier)
    ? order.suggestedCarrier
    : null;
  const selected: TrendyolCarrierCode | '' = picked ?? suggested ?? '';
  const currentCode = trendyolCarrierCode(order.cargoProvider);
  const waiting = sent !== null && sent.from === order.cargoProvider;
  const sameAsCurrent = selected !== '' && selected === currentCode && !waiting;
  const busy = change.isPending || clear.isPending;

  const submit = () => {
    if (!selected) return;
    change.mutate(selected, {
      onSuccess: () => {
        toast.success(
          'Kargo değişikliği Trendyol’a gönderildi. Yeni takip numarası sonraki sipariş çekmede gelir.',
        );
        setSent({ carrier: selected, from: order.cargoProvider });
        setConfirmOpen(false);
        setPicked(null);
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        setConfirmOpen(false);
      },
    });
  };

  return (
    <InfoCard icon={ArrowLeftRight} tone="sky" title="Kargo firması değiştir">
      {order.suggestedCarrier && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            title={order.suggestedCarrierNote ?? undefined}
            className="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-800 ring-1 ring-sky-200"
          >
            Kargo önerisi: {trendyolCarrierLabel(order.suggestedCarrier)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 rounded-full px-2.5 text-xs"
            disabled={busy}
            onClick={() =>
              clear.mutate(undefined, {
                onSuccess: () => {
                  toast.success('Kargo önerisi kaldırıldı');
                  setPicked(null);
                },
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {clear.isPending ? 'Kaldırılıyor…' : 'Öneriyi kaldır'}
          </Button>
        </div>
      )}

      <div className="space-y-2.5">
        <div className="space-y-1">
          <Label htmlFor="trendyol-carrier" className="text-xs text-muted-foreground">
            Kargo firması
          </Label>
          <Select
            value={selected}
            onValueChange={(v) => {
              if (isTrendyolCarrierCode(v)) setPicked(v);
            }}
            disabled={busy}
          >
            <SelectTrigger id="trendyol-carrier" className="w-full">
              <SelectValue placeholder="Kargo firması seçin" />
            </SelectTrigger>
            <SelectContent>
              {TRENDYOL_CARRIERS.map((c) => (
                <SelectItem key={c.code} value={c.code}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {waiting && sent && (
          <p role="status" className="text-xs text-muted-foreground">
            {trendyolCarrierLabel(sent.carrier)} gönderildi; siparişler yeniden çekilince görünür. Trendyol
            aynı siparişte 5 dakikada bir değişikliğe izin verir.
          </p>
        )}
        {sameAsCurrent && (
          <p className="text-xs text-muted-foreground">
            Siparişin mevcut kargo firması zaten bu firma.
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-full border-sky-300 text-sky-700"
          disabled={!selected || sameAsCurrent || busy}
          onClick={() => {
            // Fixed now: a refetched suggestion must not change what is being confirmed.
            if (selected) setPicked(selected);
            setConfirmOpen(true);
          }}
        >
          Kargo firması değiştir
        </Button>
      </div>

      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => !open && !change.isPending && setConfirmOpen(false)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selected
                ? `Kargo firması “${trendyolCarrierLabel(selected)}” olarak değiştirilsin mi?`
                : 'Kargo firması değiştirilsin mi?'}
            </DialogTitle>
            <DialogDescription>
              Bu işlem Trendyol&apos;da canlı değişiklik yapar. Yeni takip numarası sonraki sipariş
              çekmede gelir; eski etiketi kullanmayın.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={change.isPending}
              onClick={() => setConfirmOpen(false)}
            >
              Vazgeç
            </Button>
            <Button disabled={!selected || change.isPending} onClick={submit}>
              {change.isPending ? 'Gönderiliyor…' : 'Onayla'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InfoCard>
  );
}
