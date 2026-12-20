/** PH2-02: consolidates the lines of many orders into one pick list by SKU. Pure. */

export interface PickLine {
  orderId: string;
  sku: string;
  name: string;
  barcode: string | null;
  quantity: number;
  /** Shelf location when the warehouse tracks it. */
  location?: string | null;
}

export interface PickRow {
  sku: string;
  name: string;
  barcode: string | null;
  location: string | null;
  quantity: number;
  orderIds: string[];
}

/** Rows are sorted by location then SKU so the picker walks the aisle once. */
export function buildPickingList(lines: PickLine[]): PickRow[] {
  const bySku = new Map<string, PickRow>();
  for (const l of lines) {
    if (!(l.quantity > 0)) continue;
    const row = bySku.get(l.sku);
    if (row) {
      row.quantity += l.quantity;
      if (!row.orderIds.includes(l.orderId)) row.orderIds.push(l.orderId);
      row.location ??= l.location ?? null;
      row.barcode ??= l.barcode;
    } else {
      bySku.set(l.sku, {
        sku: l.sku,
        name: l.name,
        barcode: l.barcode,
        location: l.location ?? null,
        quantity: l.quantity,
        orderIds: [l.orderId],
      });
    }
  }
  return [...bySku.values()].sort(
    (a, b) =>
      (a.location ?? '\uffff').localeCompare(b.location ?? '\uffff') ||
      a.sku.localeCompare(b.sku),
  );
}
