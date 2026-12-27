import { safeTrackingUrl, type OrderStatus } from '@/lib/orders';

/** Hepsiburada line cancellation reason codes and Turkish labels (INT-HB-03b). */
export const HEPSIBURADA_CANCEL_REASONS = [
  { id: 12, label: 'Stok yok' },
  { id: 21, label: 'Uzun tedarik süresi' },
  { id: 30, label: 'Tedarik süresi geçti' },
  { id: 80, label: 'Üründe fiyat hatası' },
  { id: 81, label: 'Yanlış barkod eşleşmesi' },
  { id: 82, label: 'Kargo çıkışı yapılamadı' },
  { id: 83, label: 'Ürün tedarik edilemedi' },
  { id: 2023, label: 'Doğal afet' },
] as const;

export type HepsiburadaCancelReasonId = (typeof HEPSIBURADA_CANCEL_REASONS)[number]['id'];

export function isHepsiburadaCancelReasonId(value: unknown): value is HepsiburadaCancelReasonId {
  return (
    typeof value === 'number' &&
    HEPSIBURADA_CANCEL_REASONS.some((reason) => reason.id === value)
  );
}

/** Hepsiburada claim rejection reason codes and Turkish labels (INT-HB-03c). */
export const HEPSIBURADA_CLAIM_REJECT_REASONS = [
  { code: 'CustomerReturnedWrongItem', label: 'Yanlış ürün iade edildi' },
  { code: 'ProductIsDamaged', label: 'Ürün hasarlı' },
  { code: 'MissingQuantity', label: 'Eksik adet' },
  { code: 'ProductNotDefective', label: 'Ürün kusurlu değil' },
  { code: 'ProductSentComplete', label: 'Ürün eksiksiz gönderildi' },
  {
    code: 'MissingItemOrPartCannotBeSupplied',
    label: 'Eksik ürün/parça tedarik edilemiyor',
  },
  { code: 'Other', label: 'Diğer' },
] as const;

export type HepsiburadaClaimRejectReason =
  (typeof HEPSIBURADA_CLAIM_REJECT_REASONS)[number]['code'];

export function isHepsiburadaClaimRejectReason(
  value: unknown,
): value is HepsiburadaClaimRejectReason {
  return (
    typeof value === 'string' &&
    HEPSIBURADA_CLAIM_REJECT_REASONS.some((reason) => reason.code === value)
  );
}

export const HEPSIBURADA_CLAIM_FINALIZE_OPTIONS = [
  { value: 'Refund', label: 'Para iadesi' },
  { value: 'Change', label: 'Değişim' },
] as const;

export type HepsiburadaClaimFinalizedWith =
  (typeof HEPSIBURADA_CLAIM_FINALIZE_OPTIONS)[number]['value'];

export type HepsiburadaOrderAction =
  | 'package'
  | 'unpack'
  | 'carrier'
  | 'label'
  | 'ship'
  | 'cancel'
  | 'deliver';

const PRE_SHIP_STATUSES: readonly OrderStatus[] = ['created', 'picking', 'unpacked', 'invoiced'];
const POST_SHIP_STATUSES: readonly OrderStatus[] = ['shipped', 'undelivered'];

/** Actions shown on the Hepsiburada order card for the current local order status. */
export function hepsiburadaOrderActions(status: OrderStatus): readonly HepsiburadaOrderAction[] {
  if (PRE_SHIP_STATUSES.includes(status)) {
    return ['package', 'unpack', 'carrier', 'label', 'ship', 'cancel'];
  }
  if (POST_SHIP_STATUSES.includes(status)) {
    return ['deliver', 'label'];
  }
  return [];
}

/** Validates optional parcelQuantity (1-99 integer) and deci (0 < x <= 1000) for packaging. */
export function validateHepsiburadaPackageInput(
  parcelQuantityText: string,
  deciText: string,
):
  | { ok: true; payload: { parcelQuantity?: number; deci?: number } }
  | { ok: false; error: string } {
  const payload: { parcelQuantity?: number; deci?: number } = {};
  const qtyTrimmed = parcelQuantityText.trim();
  if (qtyTrimmed !== '') {
    if (!/^\d+$/.test(qtyTrimmed)) {
      return { ok: false, error: 'Koli adedi 1 ile 99 arasında tam sayı olmalıdır.' };
    }
    const qty = Number(qtyTrimmed);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      return { ok: false, error: 'Koli adedi 1 ile 99 arasında tam sayı olmalıdır.' };
    }
    payload.parcelQuantity = qty;
  }

  const deciTrimmed = deciText.trim().replace(',', '.');
  if (deciTrimmed !== '') {
    const deci = Number(deciTrimmed);
    if (!Number.isFinite(deci) || deci <= 0 || deci > 1000) {
      return { ok: false, error: 'Desi 0’dan büyük ve en fazla 1000 olmalıdır.' };
    }
    payload.deci = deci;
  }

  return { ok: true, payload };
}

/** Validates seller-managed shipping tracking number (1-64) and optional https tracking URL. */
export function validateHepsiburadaShipInput(
  trackingNumberText: string,
  trackingUrlText: string,
):
  | { ok: true; payload: { trackingNumber: string; trackingUrl?: string } }
  | { ok: false; error: string } {
  const trackingNumber = trackingNumberText.trim();
  if (trackingNumber.length < 1 || trackingNumber.length > 64) {
    return { ok: false, error: 'Takip numarası 1 ile 64 karakter arasında olmalıdır.' };
  }

  const urlTrimmed = trackingUrlText.trim();
  if (urlTrimmed !== '') {
    const safe = safeTrackingUrl(urlTrimmed);
    if (!safe) {
      return { ok: false, error: 'Takip bağlantısı geçerli bir https:// adresi olmalıdır.' };
    }
    return { ok: true, payload: { trackingNumber, trackingUrl: safe } };
  }

  return { ok: true, payload: { trackingNumber } };
}

/** Claim rejection statement must be 1-500 characters after trimming. */
export function isValidClaimRejectStatement(statement: string): boolean {
  const len = statement.trim().length;
  return len >= 1 && len <= 500;
}
