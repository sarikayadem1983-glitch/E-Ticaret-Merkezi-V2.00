'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { Textarea } from '@/components/ui/textarea';
import {
  type ClaimDecision,
  useDecideTrendyolClaim,
  useWaitingTrendyolClaims,
  type WaitingClaimItem,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';

export const REJECT_REASONS = [
  { id: 451, label: 'Ürün analize gönderilecek' },
  { id: 1651, label: 'İade paketi bana ulaşmadı (iadeden 24 saat sonra)' },
] as const;

export interface ClaimGroup {
  claimId: string;
  orderNumber: string;
  itemIds: string[];
}

/** One row per claim; its waiting items are decided together. */
export function groupClaims(items: readonly WaitingClaimItem[]): ClaimGroup[] {
  const map = new Map<string, ClaimGroup>();
  for (const i of items) {
    const g = map.get(i.claimId) ?? { claimId: i.claimId, orderNumber: i.orderNumber, itemIds: [] };
    if (!g.itemIds.includes(i.claimItemId)) g.itemIds.push(i.claimItemId);
    map.set(i.claimId, g);
  }
  return [...map.values()];
}

/**
 * INT-TY-03c-2: Trendyol return claims waiting for the seller. The list is a
 * live read made only on demand; approve/reject are live writes, each confirmed.
 * Accepted items restock locally with the next claims pull.
 */
export function TrendyolClaimsPanel({ companyId, accountId }: { companyId: string; accountId: string }) {
  const [load, setLoad] = useState(false);
  const waiting = useWaitingTrendyolClaims(companyId, accountId, load);
  const decide = useDecideTrendyolClaim(companyId, accountId);
  const [done, setDone] = useState<string[]>([]);
  const [target, setTarget] = useState<{ group: ClaimGroup; action: 'approve' | 'reject' } | null>(
    null,
  );
  const [reason, setReason] = useState('451');
  const [description, setDescription] = useState('');

  const groups = groupClaims(waiting.data?.data ?? []).filter((g) => !done.includes(g.claimId));
  const close = () => {
    setTarget(null);
    setReason('451');
    setDescription('');
  };
  const descOk = description.trim().length > 0 && description.trim().length <= 500;

  const submit = () => {
    if (!target) return;
    const base = { claimId: target.group.claimId, claimItemIds: target.group.itemIds };
    const body: ClaimDecision =
      target.action === 'approve'
        ? { action: 'approve', ...base }
        : {
            action: 'reject',
            ...base,
            reasonId: Number(reason) as 451 | 1651,
            description: description.trim(),
          };
    decide.mutate(body, {
      onSuccess: () => {
        toast.success(
          target.action === 'approve'
            ? 'İade Trendyol’da onaylandı. Stok, iadeler yeniden çekilince işlenir.'
            : 'Ret talebi Trendyol’a gönderildi.',
        );
        setDone((d) => [...d, target.group.claimId]);
        close();
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        close();
      },
    });
  };

  return (
    <section aria-label="Bekleyen Trendyol iadeleri" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-brand-navy">Bekleyen iadeler (Trendyol)</h3>
          <p className="text-sm text-muted-foreground">
            Son 30 günün onay bekleyen iadeleri. Onay ve ret canlı mağazaya yazılır.
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-10"
          disabled={waiting.isFetching}
          onClick={() => (load ? void waiting.refetch() : setLoad(true))}
        >
          {load ? 'Yenile' : 'Bekleyen iadeleri getir'}
        </Button>
      </div>

      {waiting.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(waiting.error)}</AlertDescription>
        </Alert>
      )}
      {waiting.isSuccess && groups.length === 0 && (
        <p className="text-sm text-muted-foreground">Onay bekleyen iade yok.</p>
      )}
      {waiting.data?.meta.truncated && (
        <p className="text-sm text-amber-700">Liste uzun; yalnızca ilk sayfalar gösteriliyor.</p>
      )}
      {groups.length > 0 && (
        <ul className="divide-y rounded-md border">
          {groups.map((g) => (
            <li key={g.claimId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <span>
                Sipariş <span className="font-mono">{g.orderNumber}</span> · {g.itemIds.length} kalem
              </span>
              <span className="flex gap-2">
                <Button
                  variant="secondary"
                  className="min-h-10"
                  disabled={decide.isPending}
                  onClick={() => setTarget({ group: g, action: 'approve' })}
                >
                  Onayla
                </Button>
                <Button
                  variant="outline"
                  className="min-h-10"
                  disabled={decide.isPending}
                  onClick={() => setTarget({ group: g, action: 'reject' })}
                >
                  Reddet
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {target?.action === 'approve'
                ? 'İade Trendyol’da onaylansın mı?'
                : 'Trendyol’a ret talebi gönderilsin mi?'}
            </DialogTitle>
            <DialogDescription>
              {target?.action === 'approve'
                ? 'Müşteriye iade ödemesi başlar. Geri alınamaz.'
                : 'Trendyol talebi inceler. Dosya gerektiren nedenler henüz desteklenmiyor.'}
            </DialogDescription>
          </DialogHeader>
          {target?.action === 'reject' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="reject-reason">Neden</Label>
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger id="reject-reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REJECT_REASONS.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="reject-desc">Açıklama</Label>
                <Textarea
                  id="reject-desc"
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant={target?.action === 'approve' ? 'default' : 'destructive'}
              disabled={decide.isPending || (target?.action === 'reject' && !descOk)}
              onClick={submit}
            >
              Gönder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
