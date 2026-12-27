'use client';

import { Download, Package } from 'lucide-react';
import { useState } from 'react';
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
import {
  useHepsiburadaCancelItem,
  useHepsiburadaCarriers,
  useHepsiburadaChangeCarrier,
  useHepsiburadaDeliver,
  useHepsiburadaPackage,
  useHepsiburadaShip,
  useHepsiburadaUnpack,
} from '@/hooks/orders';
import { downloadFile, errorMessage } from '@/lib/api';
import {
  HEPSIBURADA_CANCEL_REASONS,
  type HepsiburadaOrderAction,
  hepsiburadaOrderActions,
  isHepsiburadaCancelReasonId,
  validateHepsiburadaPackageInput,
  validateHepsiburadaShipInput,
} from '@/lib/hepsiburada';
import type { OrderDetail } from '@/lib/types';

type DialogAction = Exclude<HepsiburadaOrderAction, 'label'>;

const BUTTON_LABEL: Record<HepsiburadaOrderAction, string> = {
  package: 'Paketle',
  unpack: 'Paketi boz',
  carrier: 'Kargo firması değiştir',
  label: 'Etiket indir',
  ship: 'Kargoya verildi',
  cancel: 'İptal et',
  deliver: 'Teslim edildi',
};

const DIALOG_TITLE: Record<DialogAction, string> = {
  package: 'Sipariş Hepsiburada’da paketlensin mi?',
  unpack: 'Paket Hepsiburada’da bozulsun mu?',
  carrier: 'Hepsiburada kargo firması değiştirilsin mi?',
  ship: 'Sipariş kargoya verildi olarak bildirilsin mi?',
  cancel: 'Sipariş kalemi Hepsiburada’da iptal edilsin mi?',
  deliver: 'Sipariş teslim edildi olarak bildirilsin mi?',
};

const DIALOG_DESC: Record<DialogAction, string> = {
  package: 'Paketleme isteği canlı Hepsiburada mağazasına gönderilir. Koli adedi ve desi isteğe bağlıdır.',
  unpack: 'Mevcut paket Hepsiburada’da bozulur. Durum sonraki sipariş çekmede güncellenir.',
  carrier: 'Kargo firması değişikliği canlı Hepsiburada mağazasına gönderilir.',
  ship: 'Yalnız kendi kargonuz ile gönderilen paketler içindir. Canlı Hepsiburada mağazasına yazılır.',
  cancel: 'Seçilen kalem Hepsiburada’da iptal edilir. Yalnız paketlenmemiş kalem iptal edilebilir.',
  deliver: 'Yalnız kendi kargonuz ile gönderilen paketler içindir. Canlı Hepsiburada mağazasına yazılır.',
};

const SUCCESS_TOAST: Record<DialogAction, string> = {
  package: 'Paketleme Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
  unpack: 'Paket bozma isteği Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
  carrier: 'Kargo firması değişikliği Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
  ship: 'Kargoya verildi bilgisi Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
  cancel: 'Kalem iptali Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
  deliver: 'Teslim edildi bilgisi Hepsiburada’ya gönderildi. Durum sonraki sipariş çekmede güncellenir.',
};

/**
 * INT-HB-03b: Live Hepsiburada order actions on the order detail page.
 * Every write requires explicit confirmation; carriers are fetched live only
 * when the carrier dialog is opened. Local status updates on the next order pull.
 */
export function HepsiburadaActionsSection({
  order,
  canWrite,
}: {
  order: OrderDetail;
  canWrite: boolean;
}) {
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const [labelBusy, setLabelBusy] = useState(false);
  const [parcelQuantity, setParcelQuantity] = useState('');
  const [deci, setDeci] = useState('');
  const [selectedCarrier, setSelectedCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [cancelItemId, setCancelItemId] = useState('');
  const [cancelReasonId, setCancelReasonId] = useState('');

  const eligible = canWrite && order.channel === 'hepsiburada';
  const pkg = useHepsiburadaPackage(order.id);
  const unpack = useHepsiburadaUnpack(order.id);
  const carriers = useHepsiburadaCarriers(order.id, eligible && dialog === 'carrier');
  const changeCarrier = useHepsiburadaChangeCarrier(order.id);
  const ship = useHepsiburadaShip(order.id);
  const deliver = useHepsiburadaDeliver(order.id);
  const cancelItem = useHepsiburadaCancelItem(order.id);

  if (!eligible) return null;
  const actions = hepsiburadaOrderActions(order.status);
  if (actions.length === 0) return null;

  const busy =
    pkg.isPending ||
    unpack.isPending ||
    changeCarrier.isPending ||
    ship.isPending ||
    deliver.isPending ||
    cancelItem.isPending;

  const openDialog = (next: DialogAction) => {
    setParcelQuantity('');
    setDeci('');
    setSelectedCarrier('');
    setTrackingNumber('');
    setTrackingUrl('');
    setCancelItemId(next === 'cancel' && order.items.length === 1 ? order.items[0].id : '');
    setCancelReasonId('');
    setDialog(next);
  };

  const closeDialog = () => {
    if (busy) return;
    setDialog(null);
  };

  const downloadLabel = async () => {
    setLabelBusy(true);
    try {
      const { blob, fileName } = await downloadFile(`orders/${order.id}/hepsiburada/label`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLabelBusy(false);
    }
  };

  const pkgCheck = validateHepsiburadaPackageInput(parcelQuantity, deci);
  const shipCheck = validateHepsiburadaShipInput(trackingNumber, trackingUrl);
  const cancelReasonNum = cancelReasonId === '' ? Number.NaN : Number(cancelReasonId);
  const cancelValid = cancelItemId !== '' && isHepsiburadaCancelReasonId(cancelReasonNum);

  const canConfirm = (() => {
    if (busy || !dialog) return false;
    if (dialog === 'package') return pkgCheck.ok;
    if (dialog === 'carrier') {
      return selectedCarrier !== '' && !carriers.isFetching && !carriers.isError;
    }
    if (dialog === 'ship') return shipCheck.ok;
    if (dialog === 'cancel') return cancelValid;
    return true;
  })();

  const submit = () => {
    if (!dialog || !canConfirm) return;
    const onSuccess = () => {
      toast.success(SUCCESS_TOAST[dialog]);
      setDialog(null);
    };
    const onError = (e: unknown) => {
      toast.error(errorMessage(e));
      setDialog(null);
    };

    if (dialog === 'package' && pkgCheck.ok) {
      pkg.mutate(pkgCheck.payload, { onSuccess, onError });
    } else if (dialog === 'unpack') {
      unpack.mutate(undefined, { onSuccess, onError });
    } else if (dialog === 'carrier') {
      changeCarrier.mutate(selectedCarrier, { onSuccess, onError });
    } else if (dialog === 'ship' && shipCheck.ok) {
      ship.mutate(shipCheck.payload, { onSuccess, onError });
    } else if (dialog === 'deliver') {
      deliver.mutate(undefined, { onSuccess, onError });
    } else if (dialog === 'cancel' && cancelValid) {
      cancelItem.mutate(
        { itemId: cancelItemId, reasonId: cancelReasonNum },
        { onSuccess, onError },
      );
    }
  };

  const carrierList = carriers.data?.carriers ?? [];

  return (
    <InfoCard icon={Package} tone="orange" title="Hepsiburada işlemleri">
      <p className="text-muted-foreground">
        Yazma işlemleri canlı mağazaya gönderilir; durum sonraki sipariş çekmede güncellenir.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {actions.map((a) =>
          a === 'label' ? (
            <Button
              key={a}
              type="button"
              variant="outline"
              size="sm"
              className="min-h-9 rounded-full"
              disabled={busy || labelBusy}
              onClick={() => void downloadLabel()}
            >
              <Download className="size-4" aria-hidden />
              {labelBusy ? 'İndiriliyor…' : BUTTON_LABEL[a]}
            </Button>
          ) : (
            <Button
              key={a}
              type="button"
              variant="outline"
              size="sm"
              className={
                a === 'cancel'
                  ? 'min-h-9 rounded-full border-destructive/40 text-destructive'
                  : 'min-h-9 rounded-full border-orange-300 text-orange-700'
              }
              disabled={busy}
              onClick={() => openDialog(a)}
            >
              {BUTTON_LABEL[a]}
            </Button>
          ),
        )}
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialog ? DIALOG_TITLE[dialog] : ''}</DialogTitle>
            <DialogDescription>{dialog ? DIALOG_DESC[dialog] : ''}</DialogDescription>
          </DialogHeader>

          {dialog === 'package' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="hb-parcel-quantity">Koli adedi (isteğe bağlı)</Label>
                <Input
                  id="hb-parcel-quantity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={99}
                  step={1}
                  placeholder="1–99"
                  value={parcelQuantity}
                  onChange={(e) => setParcelQuantity(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hb-deci">Desi (isteğe bağlı)</Label>
                <Input
                  id="hb-deci"
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  max={1000}
                  step="any"
                  placeholder="0 < x ≤ 1000"
                  value={deci}
                  onChange={(e) => setDeci(e.target.value)}
                />
              </div>
              {!pkgCheck.ok && <p className="text-sm text-destructive">{pkgCheck.error}</p>}
            </div>
          )}

          {dialog === 'carrier' && (
            <div className="space-y-3">
              {carriers.isFetching && (
                <p role="status" className="text-sm text-muted-foreground">
                  Kargo firmaları Hepsiburada’dan okunuyor…
                </p>
              )}
              {carriers.isError && (
                <div className="space-y-2">
                  <Alert variant="destructive">
                    <AlertDescription>{errorMessage(carriers.error)}</AlertDescription>
                  </Alert>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void carriers.refetch()}
                  >
                    Tekrar dene
                  </Button>
                </div>
              )}
              {carriers.isSuccess && (
                <>
                  {!carriers.data.packaged && (
                    <p className="text-xs text-muted-foreground">
                      Sipariş Hepsiburada’da henüz paketlenmemiş görünüyor.
                    </p>
                  )}
                  {carrierList.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Seçilebilecek kargo firması bulunamadı.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor="hb-carrier">Kargo firması</Label>
                      <Select value={selectedCarrier} onValueChange={setSelectedCarrier}>
                        <SelectTrigger id="hb-carrier" className="w-full">
                          <SelectValue placeholder="Kargo firması seçin" />
                        </SelectTrigger>
                        <SelectContent>
                          {carrierList.map((c) => (
                            <SelectItem key={c.code} value={c.code}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {dialog === 'ship' && (
            <div className="space-y-3">
              <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                Not: Bu işlem yalnız kendi kargonuz ile gönderilen siparişlerde kullanılır.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="hb-tracking-number">Takip numarası</Label>
                <Input
                  id="hb-tracking-number"
                  maxLength={64}
                  autoComplete="off"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hb-tracking-url">Takip bağlantısı (isteğe bağlı)</Label>
                <Input
                  id="hb-tracking-url"
                  type="url"
                  autoComplete="off"
                  placeholder="https://..."
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                />
              </div>
              {(trackingNumber !== '' || trackingUrl !== '') && !shipCheck.ok && (
                <p className="text-sm text-destructive">{shipCheck.error}</p>
              )}
            </div>
          )}

          {dialog === 'cancel' && (
            <div className="space-y-3">
              <Alert variant="destructive">
                <AlertDescription>
                  Hepsiburada bu iptal için ceza uygulayabilir; geri alınamaz.
                </AlertDescription>
              </Alert>
              {order.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">İptal edilecek kalem bulunamadı.</p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="hb-cancel-item">İptal edilecek kalem</Label>
                    <Select value={cancelItemId} onValueChange={setCancelItemId}>
                      <SelectTrigger id="hb-cancel-item" className="w-full">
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
                    <Label htmlFor="hb-cancel-reason">İptal nedeni</Label>
                    <Select value={cancelReasonId} onValueChange={setCancelReasonId}>
                      <SelectTrigger id="hb-cancel-reason" className="w-full">
                        <SelectValue placeholder="İptal nedeni seçin" />
                      </SelectTrigger>
                      <SelectContent>
                        {HEPSIBURADA_CANCEL_REASONS.map((r) => (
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
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InfoCard>
  );
}
