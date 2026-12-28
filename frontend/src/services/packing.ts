/**
 * Paketleme Asistanı: gerçek API (`/api/v1/pickpack`) istemcisi. Sayım ve tamamlanma
 * sunucuda yapılır; buradaki yardımcılar yalnız gösterim içindir.
 */
import { bff } from '@/lib/api';

export interface PackingLine {
  sku: string;
  name: string;
  barcode: string;
  requiredQty: number;
  scannedQty: number;
}

export interface PackingOrder {
  id: string;
  companyId: string;
  channel: string;
  orderNo: string | null;
  packStatus: 'PENDING' | 'IN_QUEUE' | 'PACKING' | 'PACKED';
  slaDeadline: string | null;
  lines: PackingLine[];
}

export interface ScanResponse {
  status: 'MATCHED';
  completed: boolean;
  lines: Omit<PackingLine, 'name'>[];
  labelTriggered: boolean;
  invoiceTriggered: boolean;
}

export const PACKING_KEY = ['pickpack', 'queue'] as const;

export const fetchPackingQueue = (companyId?: string) => {
  const params = new URLSearchParams({ limit: '30' });
  if (companyId) params.set('company_id', companyId);
  return bff<{ data: PackingOrder[] }>(`pickpack/queue?${params}`).then((r) => r.data);
};

export const scanPacking = (orderId: string, barcode: string) =>
  bff<{ data: ScanResponse }>('pickpack/scan', {
    method: 'POST',
    body: { orderId, barcode },
  }).then((r) => r.data);

export function progress(order: Pick<PackingOrder, 'lines'>): {
  scanned: number;
  required: number;
} {
  return order.lines.reduce(
    (p, l) => ({
      scanned: p.scanned + Math.min(l.scannedQty, l.requiredQty),
      required: p.required + l.requiredQty,
    }),
    { scanned: 0, required: 0 },
  );
}

/** Barcode of the first line that still needs scans (manual confirm button). */
export const nextBarcode = (order: Pick<PackingOrder, 'lines'>) =>
  order.lines.find((l) => l.scannedQty < l.requiredQty)?.barcode;

export interface PickRow {
  sku: string;
  name: string;
  barcode: string;
  quantity: number;
  orderIds: string[];
}

/**
 * Toplama listesi: kuyruktaki siparişlerin henüz okutulmamış satırlarını barkoda göre
 * birleştirir (raftan bir kerede toplamak için). Yalnız gösterim; sunucuya yazmaz.
 */
export function consolidatePicking(orders: PackingOrder[]): PickRow[] {
  const byBarcode = new Map<string, PickRow>();
  for (const o of orders) {
    for (const l of o.lines) {
      const left = l.requiredQty - l.scannedQty;
      if (!(left > 0)) continue;
      const row = byBarcode.get(l.barcode);
      if (row) {
        row.quantity += left;
        if (!row.orderIds.includes(o.id)) row.orderIds.push(o.id);
      } else {
        byBarcode.set(l.barcode, {
          sku: l.sku,
          name: l.name,
          barcode: l.barcode,
          quantity: left,
          orderIds: [o.id],
        });
      }
    }
  }
  return [...byBarcode.values()].sort(
    (a, b) => a.sku.localeCompare(b.sku) || a.name.localeCompare(b.name, 'tr'),
  );
}

/** Seçili siparişleri paketleme kuyruğuna alır (yalnız yerel durum; pazaryerine bir şey gitmez). */
export const sendToPack = (orderIds: string[]) =>
  bff<{ queued: number; skipped: number }>('orders/bulk/send-to-pack', {
    method: 'POST',
    body: { orderIds },
  });

/** Toast metni: kaç sipariş kuyruğa alındı, kaçı uygun olmadığı için atlandı. */
export function sendToPackMessage(r: { queued: number; skipped: number }): string {
  if (r.queued === 0) return 'Seçili siparişlerin hiçbiri kuyruğa alınamadı (zaten kuyrukta, paketlenmiş veya kargolanmış).';
  return r.skipped > 0
    ? `${r.queued} sipariş paketleme kuyruğuna alındı, ${r.skipped} sipariş atlandı.`
    : `${r.queued} sipariş paketleme kuyruğuna alındı.`;
}
