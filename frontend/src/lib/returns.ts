import type { OrderStatus } from './orders';

/** SHP-01 manual returns: same values as the backend (returns.dto.ts). */
export const RETURN_REASONS = [
  'damaged',
  'wrong_item',
  'not_as_described',
  'changed_mind',
  'other',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
export type ReturnStatus = 'requested' | 'approved' | 'rejected';

export const RETURN_REASON_LABEL: Record<ReturnReason, string> = {
  damaged: 'Hasarlı ürün',
  wrong_item: 'Yanlış ürün',
  not_as_described: 'Açıklamaya uymuyor',
  changed_mind: 'Vazgeçti',
  other: 'Diğer',
};

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: 'Onay bekliyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
};

export interface ReturnLine {
  id: string;
  orderItemId: string;
  sku: string;
  name: string;
  quantity: number;
  restockedQuantity: number;
}

export interface OrderReturn {
  id: string;
  companyId: string;
  orderId: string;
  channel: string;
  externalOrderNo: string | null;
  status: ReturnStatus;
  reason: ReturnReason;
  note: string | null;
  restock: boolean | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  items: ReturnLine[];
}

/** Goods have left the warehouse (backend checks again). */
const RETURNABLE: readonly OrderStatus[] = [
  'shipped',
  'at_collection_point',
  'delivered',
  'undelivered',
  'returned',
];

/** Manual returns only for orders whose returns do not come from a synced marketplace account. */
export function canOpenReturn(order: {
  status: OrderStatus;
  channelAccountId: string | null;
}): boolean {
  return order.channelAccountId === null && RETURNABLE.includes(order.status);
}

/** Units per order line still free to return: ordered minus open and approved returns. */
export function remainingByLine(
  lines: { id: string; quantity: number }[],
  returns: Pick<OrderReturn, 'status' | 'items'>[],
): Map<string, number> {
  const taken = new Map<string, number>();
  for (const r of returns) {
    if (r.status === 'rejected') continue;
    for (const i of r.items) taken.set(i.orderItemId, (taken.get(i.orderItemId) ?? 0) + i.quantity);
  }
  return new Map(lines.map((l) => [l.id, Math.max(l.quantity - (taken.get(l.id) ?? 0), 0)]));
}
