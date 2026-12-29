'use client';

import { Copy, Package } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { InfoCard } from '@/components/orders/info-card';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useN11Approve, useN11CancelItem, useN11Cargo } from '@/hooks/orders';
import { errorMessage } from '@/lib/api';
import {
  isN11CancelReasonId,
  N11_CANCEL_REASONS,
  type N11OrderAction,
  n11OrderActions,
  validateN11CancelQuantity,
} from '@/lib/n11';
import { formatDateTime, safeTrackingUrl } from '@/lib/orders';
import type { OrderDetail } from '@/lib/types';

const BUTTON_LABEL: Record<N11OrderAction, string> = {
  approve: 'Onayla',
  cargo: 'Kargo bilgisi',
  cancel: 'İptal et',
};

const DIALOG_TITLE: Record<N11OrderAction, string> = {
  approve: 'Sipariş n11’de onaylansın mı?',
  cargo: 'n11 kargo bilgisi',
  cancel: 'Sipariş kalemi n11’de iptal edilsin mi?',
};

const DIALOG_DESC: Record<N11OrderAction, string> = {
  approve:
    'Onay bekleyen kalemler canlı n11 mağazasında onaylanır. Durum sonraki sipariş çekmede güncellenir.',
  cargo: 'Canlı n11 mağazasından okunan kargo ve kampanya bilgileri.',
  cancel:
    'Seçilen kalemin belirtilen adedi n11’de iptal edilir. Durum sonraki sipariş çekmede güncellenir.',
};

function formatShipBy(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatDateTime(iso);
}

/**
 * INT-N11-03b: Live n11 order actions on the order detail page.
 * Approve and cancel require explicit confirmation; cargo info is fetched live
 * only when its dialog is opened. Local status updates on the next order pull.
 */
export function N11ActionsSection({
  order,
  canWrite,
}: {
  order: OrderDetail;
  canWrite: boolean;
}) {
  const [dialog, setDialog] = useState<N11OrderAction | null>(null);
  const [cancelItemId, setCancelItemId] = useState('');
  const [cancelQuantity, setCancelQuantity] = useState('');
  const [cancelReasonId, setCancelReasonId] = useState('');
  const submittingRef = useRef(false);

  const isN11 = order.channel === 'n11';
  const approve = useN11Approve(order.id);
  const cargo = useN11Cargo(order.id, isN11 && dialog === 'cargo');
  const cancelItem = useN11CancelItem(order.id);

  if (!isN11) return null;
  const actions = n11OrderActions(order.status).filter((a) => a === 'cargo' || canWrite);
  if (actions.length === 0) return null;

  const busy = approve.isPending || cancelItem.isPending;
  const hasWriteAction = actions.some((a) => a !== 'cargo');

  const openDialog = (next: N11OrderAction) => {
    if (next === 'cancel' && order.items.length === 1) {
      setCancelItemId(order.items[0].id);
      setCancelQuantity(String(order.items[0].quantity));
    } else {
      setCancelItemId('');
      setCancelQuantity('');
    }
    setCancelReasonId('');
    setDialog(next);
  };

  const closeDialog = () => {
    if (busy || submittingRef.current) return;
    setDialog(null);
  };

  const selectedItem = order.items.find((i) => i.id === cancelItemId);
  const qtyCheck = selectedItem
    ? validateN11CancelQuantity(cancelQuantity, selectedItem.quantity)
    : null;
  const cancelReasonNum = cancelReasonId === '' ? Number.NaN : Number(cancelReasonId);
  const cancelValid =
    selectedItem !== undefined &&
    qtyCheck !== null &&
    qtyCheck.ok &&
    isN11CancelReasonId(cancelReasonNum);

  const canConfirm = (() => {
    if (busy || !dialog || dialog === 'cargo') return false;
    if (dialog === 'cancel') return cancelValid;
    return true;
  })();

  const copyCampaignCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Kampanya kodu kopyalandı.');
    } catch {
      toast.error('Kampanya kodu kopyalanamadı.');
    }
  };

  const submit = () => {
    if (!dialog || !canConfirm || submittingRef.current) return;
    submittingRef.current = true;

    const onError = (e: unknown) => {
      toast.error(errorMessage(e));
      setDialog(null);
    };
    const onSettled = () => {
      submittingRef.current = false;
    };

    if (dialog === 'approve') {
      approve.mutate(undefined, {
        onSuccess: (res) => {
          if (res.data.refused > 0) {
            toast.warning(
              `${res.data.approved} kalem onaylandı, ${res.data.refused} kalem reddedildi. Durum sonraki sipariş çekmede güncellenir.`,
            );
          } else {
            toast.success(
              `${res.data.approved} kalem n11’de onaylandı. Durum sonraki sipariş çekmede güncellenir.`,
            );
          }
          setDialog(null);
        },
        onError,
        onSettled,
      });
    } else if (dialog === 'cancel' && cancelValid && qtyCheck?.ok) {
      cancelItem.mutate(
        {
          itemId: cancelItemId,
          quantity: qtyCheck.quantity,
          reasonId: cancelReasonNum,
        },
        {
          onSuccess: () => {
            toast.success(
              'Kalem iptali n11’e gönderildi. Durum sonraki sipariş çekmede güncellenir.',
            );
            setDialog(null);
          },
          onError,
          onSettled,
        },
      );
    } else {
      submittingRef.current = false;
    }
  };

  const campaignCode = cargo.data?.campaignCode ?? null;
  const trackingLink = cargo.data ? safeTrackingUrl(cargo.data.trackingUrl) : null;
  const shipByLabel = cargo.data ? formatShipBy(cargo.data.shipBy) : null;

  return (
    <InfoCard icon={Package} tone="violet" title="n11 işlemleri">
      <p className="text-muted-foreground">
        {hasWriteAction
          ? 'Yazma işlemleri canlı mağazaya gönderilir; durum sonraki sipariş çekmede güncellenir.'
          : 'Kargo bilgisi canlı n11 mağazasından okunur.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button
            key={a}
            type="button"
            variant="outline"
            size="sm"
            className={
              a === 'cancel'
                ? 'min-h-9 rounded-full border-destructive/40 text-destructive'
                : a === 'approve'
                  ? 'min-h-9 rounded-full border-violet-300 text-violet-700'
                  : 'min-h-9 rounded-full'
            }
            disabled={busy}
            onClick={() => openDialog(a)}
          >
            {BUTTON_LABEL[a]}
          </Button>
        ))}
      </div>
      {order.status === 'created' && (
        <p className="mt-2 text-xs text-muted-foreground">
          Onaylanmamış siparişin iptali yalnız n11 panelinden yapılır.
        </p>
      )}

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialog ? DIALOG_TITLE[dialog] : ''}</DialogTitle>
            <DialogDescription>{dialog ? DIALOG_DESC[dialog] : ''}</DialogDescription>
          </DialogHeader>

          {dialog === 'cargo' && (
            <div className="space-y-3">
              {cargo.isFetching && (
                <p role="status" className="text-sm text-muted-foreground">
                  Kargo bilgisi n11’den okunuyor…
                </p>
              )}
              {cargo.isError && (
                <div className="space-y-2">
                  <Alert variant="destructive">
                    <AlertDescription>{errorMessage(cargo.error)}</AlertDescription>
                  </Alert>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void cargo.refetch()}
                  >
                    Tekrar dene
                  </Button>
                </div>
              )}
              {cargo.isSuccess && (
                <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Durum</dt>
                  <dd className="font-medium">{cargo.data.status ?? '—'}</dd>
                  <dt className="text-muted-foreground">Kargo firması</dt>
                  <dd className="font-medium">{cargo.data.carrier ?? '—'}</dd>
                  <dt className="text-muted-foreground">Kampanya kodu</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    {campaignCode ? (
                      <>
                        <code className="rounded bg-muted px-2 py-0.5 font-mono text-xs break-all select-all">
                          {campaignCode}
                        </code>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => void copyCampaignCode(campaignCode)}
                        >
                          <Copy className="size-3.5" aria-hidden />
                          Kopyala
                        </Button>
                      </>
                    ) : (
                      '—'
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Takip numarası</dt>
                  <dd className="font-mono break-all">
                    {cargo.data.trackingNumber ? (
                      trackingLink ? (
                        <a
                          href={trackingLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline"
                        >
                          {cargo.data.trackingNumber}
                        </a>
                      ) : (
                        cargo.data.trackingNumber
                      )
                    ) : (
                      '—'
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Takip bağlantısı</dt>
                  <dd className="break-all">
                    {trackingLink ? (
                      <a
                        href={trackingLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        {trackingLink}
                      </a>
                    ) : (
                      cargo.data.trackingUrl ?? '—'
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Son kargolama</dt>
                  <dd className="tabular-nums">{shipByLabel ?? '—'}</dd>
                </dl>
              )}
            </div>
          )}

          {dialog === 'cancel' && (
            <div className="space-y-3">
              <Alert variant="destructive">
                <AlertDescription>
                  n11 bu iptal için ceza uygulayabilir; geri alınamaz.
                </AlertDescription>
              </Alert>
              {order.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">İptal edilecek kalem bulunamadı.</p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="n11-cancel-item">İptal edilecek kalem</Label>
                    <Select
                      value={cancelItemId}
                      onValueChange={(v) => {
                        setCancelItemId(v);
                        const item = order.items.find((i) => i.id === v);
                        setCancelQuantity(item ? String(item.quantity) : '');
                      }}
                    >
                      <SelectTrigger id="n11-cancel-item" className="w-full">
                        <SelectValue placeholder="Kalem seçin" />
                      </SelectTrigger>
                      <SelectContent>
                        {order.items.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name} ({item.sku} · {item.quantity} adet)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="n11-cancel-quantity">İptal adedi</Label>
                    <Input
                      id="n11-cancel-quantity"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={selectedItem ? Math.min(selectedItem.quantity, 10_000) : 1}
                      step={1}
                      disabled={!selectedItem}
                      value={cancelQuantity}
                      onChange={(e) => setCancelQuantity(e.target.value)}
                    />
                    {selectedItem && cancelQuantity !== '' && qtyCheck && !qtyCheck.ok && (
                      <p className="text-sm text-destructive">{qtyCheck.error}</p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="n11-cancel-reason">İptal nedeni</Label>
                    <Select value={cancelReasonId} onValueChange={setCancelReasonId}>
                      <SelectTrigger id="n11-cancel-reason" className="w-full">
                        <SelectValue placeholder="İptal nedeni seçin" />
                      </SelectTrigger>
                      <SelectContent>
                        {N11_CANCEL_REASONS.map((r) => (
                          <SelectItem key={r.id} value={String(r.id)}>
                            {r.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </div>
          )}

          <DialogFooter>
            {dialog === 'cargo' ? (
              <Button type="button" variant="outline" onClick={closeDialog}>
                Kapat
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={closeDialog}>
                  Vazgeç
                </Button>
                <Button
                  type="button"
                  variant={dialog === 'cancel' ? 'destructive' : 'default'}
                  disabled={!canConfirm}
                  onClick={submit}
                >
                  {busy ? 'Gönderiliyor…' : 'Onayla'}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InfoCard>
  );
}
