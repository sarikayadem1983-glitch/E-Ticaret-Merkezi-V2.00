'use client';

import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
    <section aria-label="Kargo" className="rounded-xl border bg-card p-4 shadow-xs">
      <h2 className="text-sm font-medium text-brand-navy">Kargo</h2>
      {order.trackingNo === null ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Pazaryeri henüz kargo takip numarası atamadı; siparişleri yeniden çekince görünür.
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Firma</dt>
            <dd>{order.cargoProvider ?? '—'}</dd>
            <dt className="text-muted-foreground">Takip no</dt>
            <dd className="font-mono">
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
            <Button variant="outline" className="min-h-10" onClick={() => setPrinting(true)}>
              <Printer className="size-4" aria-hidden />
              Etiketi oluştur / yazdır
            </Button>
            {canLabel && (
              <Button variant="outline" className="min-h-10" disabled={busy} onClick={download}>
                <Download className="size-4" aria-hidden />
                Kargo etiketi indir
              </Button>
            )}
          </div>
        </div>
      )}
      <LabelPrintDialog orders={printing ? [order] : null} onClose={() => setPrinting(false)} />
    </section>
  );
}
