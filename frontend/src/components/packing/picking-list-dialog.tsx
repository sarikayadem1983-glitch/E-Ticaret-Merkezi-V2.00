'use client';

import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { consolidatePicking, type PackingOrder } from '@/services/packing';

export function PickingListDialog({ orders }: { orders: PackingOrder[] }) {
  const rows = consolidatePicking(orders);
  const total = rows.reduce((s, r) => s + r.quantity, 0);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={rows.length === 0}>
          <ClipboardList className="size-4" aria-hidden /> Toplama listesi
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Toplama listesi</DialogTitle>
          <DialogDescription>
            Kuyruktaki {orders.length} siparişin okutulmamış ürünleri,
            SKU&apos;ya göre birleştirildi: {rows.length} kalem, {total} adet.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-auto">
          <table className="ops-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Ürün</th>
                <th>Barkod</th>
                <th>Adet</th>
                <th>Sipariş</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.barcode}>
                  <td className="tabular-nums">{r.sku}</td>
                  <td>{r.name}</td>
                  <td className="tabular-nums">{r.barcode}</td>
                  <td className="font-semibold tabular-nums">{r.quantity}</td>
                  <td className="tabular-nums">{r.orderIds.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
