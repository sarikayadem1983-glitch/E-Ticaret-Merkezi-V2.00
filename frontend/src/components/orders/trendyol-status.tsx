'use client';

import { Megaphone } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type ChannelStatusRequest, useSendChannelStatus } from '@/hooks/orders';
import { errorMessage } from '@/lib/api';
import type { Order } from '@/lib/types';

type Action = ChannelStatusRequest['status'];

/** Same rule as the backend: 3 characters, year (20xx), 9 digits. */
export const INVOICE_NO = /^[A-Z0-9]{3}20\d{2}\d{9}$/;

export const UNSUPPLIED_REASONS: readonly { id: number; label: string }[] = [
  { id: 500, label: 'Stok tükendi' },
  { id: 501, label: 'Kusurlu / hasarlı ürün' },
  { id: 502, label: 'Hatalı fiyat' },
  { id: 503, label: 'Hatalı görsel / barkod / adet' },
  { id: 504, label: 'Entegrasyon hatası' },
  { id: 505, label: 'Toplu alım' },
  { id: 506, label: 'Mücbir sebep' },
];

/** Which writes the backend accepts from the local status (ORD-02 + Trendyol rules). */
export function allowedActions(status: Order['status']): Action[] {
  if (status === 'created') return ['picking', 'invoiced', 'unsupplied'];
  if (status === 'picking') return ['invoiced', 'unsupplied'];
  if (status === 'unpacked' || status === 'repack') return ['picking', 'invoiced'];
  return [];
}

const TITLE: Record<Action, string> = {
  picking: 'Trendyol’a “Toplanıyor” bildirilsin mi?',
  invoiced: 'Trendyol’a fatura numarası bildirilsin mi?',
  unsupplied: 'Paket Trendyol’da iptal edilsin mi (tedarik edilemiyor)?',
};

const BUTTON: Record<Action, string> = {
  picking: 'Toplanıyor bildir',
  invoiced: 'Fatura bildir',
  unsupplied: 'Tedarik edemiyorum',
};

/**
 * INT-TY-03c: sends the package status of a Trendyol order to Trendyol. Every
 * send is a live write, so each one asks for confirmation. The local status
 * changes only after the next order pull.
 */
export function TrendyolStatusSection({ order, canWrite }: { order: Order; canWrite: boolean }) {
  const send = useSendChannelStatus(order.id);
  const [action, setAction] = useState<Action | null>(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [reason, setReason] = useState('500');
  if (!canWrite || order.channel !== 'trendyol') return null;
  const actions = allowedActions(order.status);
  if (actions.length === 0) return null;

  const invoiceOk = INVOICE_NO.test(invoiceNo);
  const close = () => {
    setAction(null);
    setInvoiceNo('');
    setReason('500');
  };
  const submit = () => {
    if (!action) return;
    const body: ChannelStatusRequest =
      action === 'invoiced'
        ? { status: 'invoiced', invoiceNumber: invoiceNo }
        : action === 'unsupplied'
          ? { status: 'unsupplied', reasonId: Number(reason) }
          : { status: 'picking' };
    send.mutate(body, {
      onSuccess: () => {
        toast.success('Trendyol’a gönderildi. Yeni durum, siparişler yeniden çekilince görünür.');
        close();
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        close();
      },
    });
  };

  return (
    <InfoCard icon={Megaphone} tone="violet" title="Trendyol’da durum bildir">
      <p className="text-muted-foreground">
        Bu işlemler canlı mağazaya yazılır ve geri alınamaz.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button
            key={a}
            variant="outline"
            size="sm"
            className={
              a === 'unsupplied'
                ? 'rounded-full'
                : 'rounded-full border-indigo-300 text-indigo-700'
            }
            disabled={send.isPending}
            onClick={() => setAction(a)}
          >
            {BUTTON[a]}
          </Button>
        ))}
      </div>

      <Dialog open={action !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action ? TITLE[action] : ''}</DialogTitle>
            <DialogDescription>
              {action === 'unsupplied'
                ? 'Paketin tüm kalemleri Trendyol’da iptal edilir ve müşteriye bildirilir. Geri alınamaz.'
                : 'Bilgi canlı Trendyol mağazasına gönderilir.'}
            </DialogDescription>
          </DialogHeader>
          {action === 'invoiced' && (
            <div className="space-y-2">
              <Label htmlFor="invoice-no">Fatura numarası</Label>
              <Input
                id="invoice-no"
                value={invoiceNo}
                maxLength={16}
                autoComplete="off"
                placeholder="ABC2026000000001"
                onChange={(e) => setInvoiceNo(e.target.value.trim().toUpperCase())}
                aria-invalid={invoiceNo !== '' && !invoiceOk}
              />
              {invoiceNo !== '' && !invoiceOk && (
                <p className="text-sm text-destructive">
                  16 karakter: 3 harf/rakam, yıl ve 9 haneli sıra numarası.
                </p>
              )}
            </div>
          )}
          {action === 'unsupplied' && (
            <div className="space-y-2">
              <Label htmlFor="unsupplied-reason">İptal nedeni</Label>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger id="unsupplied-reason" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UNSUPPLIED_REASONS.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant={action === 'unsupplied' ? 'destructive' : 'default'}
              disabled={send.isPending || (action === 'invoiced' && !invoiceOk)}
              onClick={submit}
            >
              Gönder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InfoCard>
  );
}
