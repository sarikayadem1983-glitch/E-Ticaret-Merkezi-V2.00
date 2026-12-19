'use client';

import { Download, Printer, Truck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { InfoCard } from '@/components/orders/info-card';
import { LabelPrintDialog } from '@/components/orders/label-print-dialog';
import { Button } from '@/components/ui/button';
import { downloadFile, errorMessage } from '@/lib/api';
import { safeTrackingUrl } from '@/lib/orders';
import type { Order } from '@/lib/types';

/** Cargo provider, tracking number and the marketplace label download (SHP-02). */
export function CargoSection({ order }: { order: Order }) {
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  if (order.channel === 'manual') return null;
  const link = safeTrackingUrl(order.trackingUrl);
  const canLabel = order.channel === 'trendyol' && order.trackingNo !== null;

  const download = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await downloadFile(`orders/${order.id}/cargo-label`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InfoCard icon={Truck} tone="indigo" title="Kargo">
      {order.trackingNo === null ? (
        <p className="text-muted-foreground">
          Pazaryeri henüz kargo takip numarası atamadı; siparişleri yeniden çekince görünür.
        </p>
      ) : (
        <div className="space-y-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Firma</dt>
            <dd className="font-medium">{order.cargoProvider ?? '—'}</dd>
            <dt className="text-muted-foreground">Takip no</dt>
            <dd className="font-mono break-all">
              {link ? (
                <a href={link} target="_blank" rel="noopener noreferrer" className="underline">
                  {order.trackingNo}
                </a>
              ) : (
                order.trackingNo
              )}
            </dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => setPrinting(true)}
            >
              <Printer className="size-4" aria-hidden />
              Etiket yazdır
            </Button>
            {canLabel && (
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={busy}
                onClick={download}
              >
                <Download className="size-4" aria-hidden />
                Etiket indir
              </Button>
            )}
          </div>
        </div>
      )}
      <LabelPrintDialog orders={printing ? [order] : null} onClose={() => setPrinting(false)} />
    </InfoCard>
  );
}
