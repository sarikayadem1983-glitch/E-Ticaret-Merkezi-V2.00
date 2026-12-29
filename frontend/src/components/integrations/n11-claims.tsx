'use client';

import { useRef, useState } from 'react';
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
  type N11ClaimDecision,
  useDecideN11Claim,
  useWaitingN11Claims,
  type WaitingN11Claim,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import {
  formatN11Date,
  isN11ClaimRejectReasonId,
  isValidN11ClaimRejectNote,
  N11_CLAIM_REJECT_REASONS,
  type N11ClaimRejectReasonId,
} from '@/lib/n11';

/**
 * INT-N11-03c: n11 return claims waiting for the seller. The list is a live
 * read made only on demand; approve/reject are live writes, each confirmed.
 * Approving a claim does not automatically increase local stock.
 */
export function N11ClaimsPanel({
  companyId,
  accountId,
}: {
  companyId: string;
  accountId: string;
}) {
  const [load, setLoad] = useState(false);
  const waiting = useWaitingN11Claims(companyId, accountId, load);
  const decide = useDecideN11Claim(companyId, accountId);
  const [done, setDone] = useState<string[]>([]);
  const [target, setTarget] = useState<{
    claim: WaitingN11Claim;
    action: 'approve' | 'reject';
  } | null>(null);
  const [reasonId, setReasonId] = useState<N11ClaimRejectReasonId>(N11_CLAIM_REJECT_REASONS[0].id);
  const [note, setNote] = useState('');
  const submittingRef = useRef(false);

  const claims = (waiting.data?.data ?? []).filter((c) => !done.includes(c.claimId));

  const reset = () => {
    setTarget(null);
    setReasonId(N11_CLAIM_REJECT_REASONS[0].id);
    setNote('');
  };

  const close = () => {
    if (decide.isPending || submittingRef.current) return;
    reset();
  };

  const noteOk = isValidN11ClaimRejectNote(note);

  const submit = () => {
    if (!target || decide.isPending || submittingRef.current) return;
    if (target.action === 'reject' && !noteOk) return;
    submittingRef.current = true;
    const body: N11ClaimDecision =
      target.action === 'approve'
        ? {
            action: 'approve',
            claimId: target.claim.claimId,
          }
        : {
            action: 'reject',
            claimId: target.claim.claimId,
            reasonId,
            note: note.trim(),
          };
    decide.mutate(body, {
      onSuccess: () => {
        toast.success(
          target.action === 'approve'
            ? 'İade n11’de onaylandı. İade onayı stoğu otomatik artırmaz.'
            : 'Ret talebi n11’e gönderildi.',
        );
        setDone((d) => [...d, target.claim.claimId]);
        reset();
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        reset();
      },
      onSettled: () => {
        submittingRef.current = false;
      },
    });
  };

  return (
    <section aria-label="Bekleyen n11 iadeleri" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-brand-navy">Bekleyen iadeler (n11)</h3>
          <p className="text-sm text-muted-foreground">
            Onay bekleyen iadeler. Onay ve ret canlı mağazaya yazılır. İade onayı stoğu otomatik
            artırmaz.
          </p>
        </div>
        <Button
          type="button"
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
      {waiting.isSuccess && claims.length === 0 && (
        <p className="text-sm text-muted-foreground">Onay bekleyen iade yok.</p>
      )}
      {waiting.data?.meta.truncated && (
        <p className="text-sm text-amber-700">Liste uzun; yalnızca ilk sayfalar gösteriliyor.</p>
      )}
      {claims.length > 0 && (
        <ul className="divide-y rounded-md border">
          {claims.map((c) => {
            const requested = formatN11Date(c.requestedAt);
            const details = [
              c.productName,
              c.quantity !== null ? `${c.quantity} adet` : null,
              c.reason,
            ].filter(Boolean);
            return (
              <li
                key={c.claimId}
                className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5 break-words">
                  <p>
                    Talep <span className="font-mono">{c.claimId}</span>
                    {c.orderNumber && (
                      <>
                        {' '}
                        · Sipariş <span className="font-mono">{c.orderNumber}</span>
                      </>
                    )}
                    {c.status && ` · ${c.status}`}
                    {requested && ` · ${requested}`}
                  </p>
                  {details.length > 0 && (
                    <p className="text-muted-foreground">{details.join(' · ')}</p>
                  )}
                </div>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-10"
                    disabled={decide.isPending}
                    onClick={() => setTarget({ claim: c, action: 'approve' })}
                  >
                    Onayla
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10"
                    disabled={decide.isPending}
                    onClick={() => setTarget({ claim: c, action: 'reject' })}
                  >
                    Reddet
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {target?.action === 'approve'
                ? 'İade n11’de onaylansın mı?'
                : 'n11’e ret talebi gönderilsin mi?'}
            </DialogTitle>
            <DialogDescription>
              {target?.action === 'approve'
                ? 'Bu işlem canlı n11 mağazasına gönderilir ve geri alınamaz. İade onayı stoğu otomatik artırmaz.'
                : 'Ret kararı canlı n11 mağazasına gönderilir.'}
            </DialogDescription>
          </DialogHeader>

          {target?.action === 'reject' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="n11-claim-reject-reason">Neden</Label>
                <Select
                  value={String(reasonId)}
                  onValueChange={(v) => {
                    const num = Number(v);
                    if (isN11ClaimRejectReasonId(num)) setReasonId(num);
                  }}
                >
                  <SelectTrigger id="n11-claim-reject-reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {N11_CLAIM_REJECT_REASONS.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="n11-claim-reject-note">Açıklama</Label>
                <Textarea
                  id="n11-claim-reject-note"
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={decide.isPending} onClick={close}>
              Vazgeç
            </Button>
            <Button
              type="button"
              variant={target?.action === 'approve' ? 'default' : 'destructive'}
              disabled={decide.isPending || (target?.action === 'reject' && !noteOk)}
              onClick={submit}
            >
              {decide.isPending ? 'Gönderiliyor…' : 'Gönder'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
