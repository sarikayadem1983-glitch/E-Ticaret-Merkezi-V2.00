import { bff } from '@/lib/api';
import type { Order } from '@/lib/types';

/** SHP-04: what the backend returns for a printable label (personal data: never stored or logged). */
export interface ShippingLabelData {
  channel: string;
  cargoProvider: string | null;
  trackingNo: string;
  externalOrderNo: string | null;
  companyName: string;
  customer: { name: string | null; phone: string | null };
  address: { text: string; district: string | null; city: string | null };
  items: { name: string; quantity: number }[];
}

/** At most this many labels per print job (one request per order, sequential). */
export const MAX_LABELS = 50;

export const canPrintLabel = (o: Order): boolean => o.trackingNo !== null;

export async function fetchShippingLabel(orderId: string): Promise<ShippingLabelData> {
  const r = await bff<{ data: ShippingLabelData }>(`orders/${orderId}/shipping-label`);
  return r.data;
}

/** "Kayseri" -> "KAYSERİ": Turkish upper-casing for the district / city line. */
export const upperTr = (s: string): string => s.toLocaleUpperCase('tr-TR');

export function placeLine(a: ShippingLabelData['address']): string {
  const district = a.district?.trim();
  const city = a.city?.trim();
  if (district && city) return `${district} / ${upperTr(city)}`;
  return district || (city ? upperTr(city) : '');
}
