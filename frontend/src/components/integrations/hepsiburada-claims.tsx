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
  type HepsiburadaClaimDecision,
  useDecideHepsiburadaClaim,
  useWaitingHepsiburadaClaims,
  type WaitingHepsiburadaClaim,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import {
  HEPSIBURADA_CLAIM_FINALIZE_OPTIONS,
  HEPSIBURADA_CLAIM_REJECT_REASONS,
  type HepsiburadaClaimFinalizedWith,
  type HepsiburadaClaimRejectReason,
  isHepsiburadaClaimRejectReason,
  isValidClaimRejectStatement,
} from '@/lib/hepsiburada';
import { formatDateTime } from '@/lib/orders';

function formatClaimDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatDateTime(iso);
}

/**
 * INT-HB-03c: Hepsiburada return claims waiting for the seller. The list is a
 * live read made only on demand; accept/reject are live writes, each confirmed.
 * Accepting a claim does not automatically increase local stock.
 */
export function HepsiburadaClaimsPanel({
  companyId,
  accountId,
}: {
  companyId: string;
  accountId: string;
}) {
  const [load, setLoad] = useState(false);
  const waiting = useWaitingHepsiburadaClaims(companyId, accountId, load);
  const decide = useDecideHepsiburadaClaim(companyId, accountId);
  const [done, setDone] = useState<string[]>([]);
  const [target, setTarget] = useState<{
    claim: WaitingHepsiburadaClaim;
    action: 'accept' | 'reject';
  } | null>(null);
  const [finalizedWith, setFinalizedWith] = useState<HepsiburadaClaimFinalizedWith>('Refund');
  const [reason, setReason] = useState<HepsiburadaClaimRejectReason>('CustomerReturnedWrongItem');
  const [statement, setStatement] = useState('');

  const claims = (waiting.data?.data ?? []).filter((c) => !done.includes(c.claimNumber));

  const reset = () => {
    setTarget(null);
    setFinalizedWith('Refund');
    setReason('CustomerReturnedWrongItem');
    setStatement('');
  };

  const close = () => {
    if (decide.isPending) return;
    reset();
  };

  const statementOk = isValidClaimRejectStatement(statement);

  const submit = () => {
    if (!target) return;
    const body: HepsiburadaClaimDecision =
      target.action === 'accept'
        ? {
            action: 'accept',
            claimNumber: target.claim.claimNumber,
            finalizedWith,
          }
        : {
            action: 'reject',
            claimNumber: target.claim.claimNumber,
            reason,
            statement: statement.trim(),
          };
    decide.mutate(body, {
      onSuccess: () => {
        toast.success(
          target.action === 'accept'
            ? 'İade Hepsiburada’da kabul edildi. İade kabulü stoğu otomatik artırmaz.'
            : 'Ret talebi Hepsiburada’ya gönderildi.',
        );
        setDone((d) => [...d, target.claim.claimNumber]);
        reset();
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        reset();
      },
    });
  };

  return (
    <section aria-label="Bekleyen Hepsiburada iadeleri" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-brand-navy">Bekleyen iadeler (Hepsiburada)</h3>
          <p className="text-sm text-muted-foreground">
            Onay bekleyen iadeler. Kabul ve ret canlı mağazaya yazılır. İade kabulü stoğu otomatik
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
            const created = formatClaimDate(c.createdAt);
            return (
              <li
                key={c.claimNumber}
                className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
              >
                <span className="min-w-0 break-words">
                  Talep <span className="font-mono">{c.claimNumber}</span>
                  {c.orderNumber && (
                    <>
                      {' '}
                      · Sipariş <span className="font-mono">{c.orderNumber}</span>
                    </>
                  )}
                  {c.status && ` · ${c.status}`}
                  {created && ` · ${created}`}
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-10"
                    disabled={decide.isPending}
                    onClick={() => setTarget({ claim: c, action: 'accept' })}
                  >
                    Kabul et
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
              {target?.action === 'accept'
                ? 'İade Hepsiburada’da kabul edilsin mi?'
                : 'Hepsiburada’ya ret talebi gönderilsin mi?'}
            </DialogTitle>
            <DialogDescription>
              {target?.action === 'accept'
                ? 'Bu işlem canlı Hepsiburada mağazasına gönderilir ve geri alınamaz. İade kabulü stoğu otomatik artırmaz.'
                : 'Ret kararı canlı Hepsiburada mağazasına gönderilir.'}
            </DialogDescription>
          </DialogHeader>

          {target?.action === 'accept' && (
            <div className="space-y-2">
              <Label htmlFor="hb-claim-finalize">Sonuç türü</Label>
              <Select
                value={finalizedWith}
                onValueChange={(v) => {
                  if (v === 'Refund' || v === 'Change') setFinalizedWith(v);
                }}
              >
                <SelectTrigger id="hb-claim-finalize" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HEPSIBURADA_CLAIM_FINALIZE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {target?.action === 'reject' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="hb-claim-reject-reason">Neden</Label>
                <Select
                  value={reason}
                  onValueChange={(v) => {
                    if (isHepsiburadaClaimRejectReason(v)) setReason(v);
                  }}
                >
                  <SelectTrigger id="hb-claim-reject-reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HEPSIBURADA_CLAIM_REJECT_REASONS.map((r) => (
                      <SelectItem key={r.code} value={r.code}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="hb-claim-reject-statement">Açıklama</Label>
                <Textarea
                  id="hb-claim-reject-statement"
                  maxLength={500}
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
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
              variant={target?.action === 'accept' ? 'default' : 'destructive'}
              disabled={decide.isPending || (target?.action === 'reject' && !statementOk)}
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
