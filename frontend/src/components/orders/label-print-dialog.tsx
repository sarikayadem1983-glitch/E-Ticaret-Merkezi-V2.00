'use client';

import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { errorMessage } from '@/lib/api';
import { markLabelsPrinted } from '@/lib/label-printed';
import { orderLabel } from '@/lib/order-actions';
import { fetchShippingLabel, MAX_LABELS, type ShippingLabelData } from '@/lib/shipping-label';
import type { Order } from '@/lib/types';
import { ShippingLabel } from './shipping-label';

interface Loaded {
  labels: { order: Order; data: ShippingLabelData }[];
  failed: { label: string; message: string }[];
}

/** Hides the page and shows only the label root when printing: 100 x 150 mm, one label per page. */
const PRINT_CSS = `
.label-print-root { display: none; }
@page { size: 100mm 150mm; margin: 0; }
@media print {
  body > *:not(.label-print-root) { display: none !important; }
  .label-print-root { display: block !important; }
}`;

/**
 * SHP-04: fetches the customer and cargo data of the orders (one request each,
 * audited by the server) and prints the labels. The data lives only in this
 * component's state and is dropped when the dialog closes.
 */
export function LabelPrintDialog({
  orders,
  onClose,
}: {
  orders: Order[] | null;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!orders || orders.length === 0) return;
    let cancelled = false;
    void (async () => {
      const out: Loaded = { labels: [], failed: [] };
      for (const order of orders.slice(0, MAX_LABELS)) {
        if (cancelled) return;
        try {
          out.labels.push({ order, data: await fetchShippingLabel(order.id) });
        } catch (e) {
          out.failed.push({ label: orderLabel(order), message: errorMessage(e) });
        }
        if (cancelled) return;
      }
      if (orders.length > MAX_LABELS) {
        out.failed.push({
          label: `${orders.length - MAX_LABELS} sipariş`,
          message: `Bir seferde en fazla ${MAX_LABELS} etiket yazdırılır.`,
        });
      }
      setLoaded(out);
    })();
    return () => {
      cancelled = true;
      setLoaded(null);
    };
  }, [orders]);

  const open = orders !== null;
  const ready = loaded !== null;
  const count = loaded?.labels.length ?? 0;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Kargo etiketi</DialogTitle>
            <DialogDescription>
              Müşteri bilgileri pazaryeri verisinden alınır; her okuma denetim kaydına yazılır.
            </DialogDescription>
          </DialogHeader>
          {!ready && (
            <p role="status" className="text-sm text-muted-foreground">
              Etiket verisi alınıyor…
            </p>
          )}
          {loaded?.failed.map((f) => (
            <Alert key={f.label} variant="destructive">
              <AlertDescription>
                {f.label}: {f.message}
              </AlertDescription>
            </Alert>
          ))}
          {count > 0 && (
            <div className="flex justify-center overflow-auto rounded-md bg-muted p-3">
              <div style={{ transform: 'scale(0.9)', transformOrigin: 'top center' }}>
                <ShippingLabel data={loaded!.labels[0].data} />
              </div>
            </div>
          )}
          {count > 1 && (
            <p className="text-sm text-muted-foreground">
              Önizleme ilk etiket; toplam {count} etiket yazdırılacak.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Kapat
            </Button>
            <Button variant="brand" disabled={count === 0} onClick={() => {
                window.print();
                markLabelsPrinted(loaded!.labels.map((l) => l.order.id));
              }}>
              <Printer className="size-4" aria-hidden />
              Yazdır{count > 1 ? ` (${count})` : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {open &&
        count > 0 &&
        createPortal(
          <div className="label-print-root">
            <style>{PRINT_CSS}</style>
            {loaded!.labels.map(({ order, data }) => (
              <ShippingLabel key={order.id} data={data} />
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
