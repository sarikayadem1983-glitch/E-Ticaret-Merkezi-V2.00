/**
 * Paketleme Asistanı servis katmanı. Şimdilik sahte veri; gerçek API için
 * `fetchPackingQueue` ve `markPacked` içini değiştirmek yeter (arayüz aynı kalır).
 * Önerilen uçlar: GET /api/v1/packing/queue, POST /api/v1/packing/:orderId/scan,
 * POST /api/v1/packing/:orderId/complete.
 */
import type { MarketplaceCode } from '@/lib/marketplaces';

export interface PackingLine {
  sku: string;
  name: string;
  barcode: string;
  required: number;
  scanned: number;
}

export interface PackingOrder {
  id: string;
  orderNo: string;
  channel: MarketplaceCode;
  customer: string;
  status: 'waiting' | 'packed';
  lines: PackingLine[];
}

export type ScanResult =
  | { ok: true; order: PackingOrder; completed: boolean }
  | {
      ok: false;
      reason: 'wrong-product' | 'already-complete';
      order: PackingOrder;
    };

/** Pure: applies one barcode scan. Never mutates the input. */
export function scanBarcode(order: PackingOrder, barcode: string): ScanResult {
  const code = barcode.trim();
  const idx = order.lines.findIndex((l) => l.barcode === code);
  if (idx < 0) return { ok: false, reason: 'wrong-product', order };
  const line = order.lines[idx];
  if (line.scanned >= line.required)
    return { ok: false, reason: 'already-complete', order };
  const lines = order.lines.map((l, i) =>
    i === idx ? { ...l, scanned: l.scanned + 1 } : l,
  );
  const completed = lines.every((l) => l.scanned >= l.required);
  return {
    ok: true,
    completed,
    order: { ...order, lines, status: completed ? 'packed' : order.status },
  };
}

export function progress(order: PackingOrder): {
  scanned: number;
  required: number;
} {
  return order.lines.reduce(
    (p, l) => ({
      scanned: p.scanned + Math.min(l.scanned, l.required),
      required: p.required + l.required,
    }),
    { scanned: 0, required: 0 },
  );
}

const MOCK: PackingOrder[] = [
  {
    id: 'p1',
    orderNo: 'TY-1048213',
    channel: 'trendyol',
    customer: 'Ayşe Y.',
    status: 'waiting',
    lines: [
      {
        sku: 'KLF-001',
        name: 'Telefon Kılıfı Siyah',
        barcode: '8690000000011',
        required: 2,
        scanned: 0,
      },
      {
        sku: 'CAM-014',
        name: 'Ekran Koruyucu Cam',
        barcode: '8690000000028',
        required: 1,
        scanned: 0,
      },
    ],
  },
  {
    id: 'p2',
    orderNo: 'HB-7730021',
    channel: 'hepsiburada',
    customer: 'Mehmet K.',
    status: 'waiting',
    lines: [
      {
        sku: 'KBL-220',
        name: 'USB-C Kablo 1m',
        barcode: '8690000000035',
        required: 3,
        scanned: 0,
      },
    ],
  },
  {
    id: 'p3',
    orderNo: 'N11-55012',
    channel: 'n11',
    customer: 'Elif S.',
    status: 'packed',
    lines: [
      {
        sku: 'SRJ-009',
        name: 'Şarj Adaptörü 20W',
        barcode: '8690000000042',
        required: 1,
        scanned: 1,
      },
    ],
  },
];

export async function fetchPackingQueue(): Promise<PackingOrder[]> {
  return structuredClone(MOCK);
}
