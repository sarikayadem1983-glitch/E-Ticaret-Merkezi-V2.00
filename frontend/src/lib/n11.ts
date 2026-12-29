import type { OrderStatus } from '@/lib/orders';

/** n11 partial line cancellation reason codes and Turkish labels (INT-N11-03b). */
export const N11_CANCEL_REASONS = [
  { id: 61, label: 'Stok tükendi' },
  { id: 62, label: 'Kusurlu/defolu/bozuk ürün' },
  { id: 63, label: 'Hatalı fiyat' },
  { id: 64, label: 'Mücbir sebep' },
  { id: 65, label: 'Diğer' },
] as const;

export type N11CancelReasonId = (typeof N11_CANCEL_REASONS)[number]['id'];

export function isN11CancelReasonId(value: unknown): value is N11CancelReasonId {
  return (
    typeof value === 'number' &&
    N11_CANCEL_REASONS.some((reason) => reason.id === value)
  );
}

/** n11 claim rejection reason codes and Turkish labels (INT-N11-03c). */
export const N11_CLAIM_REJECT_REASONS = [
  { id: 1, label: 'Ürün kargoya sağlam teslim edildi' },
  { id: 2, label: 'Ürün zarar görmüş' },
  { id: 3, label: 'Mevzuata göre iadesi kabul edilmeyen ürün' },
  { id: 21, label: 'Özel promosyonlu ürün' },
  { id: 22, label: 'İptal ve iadesi kabul edilmeyen ürün' },
  { id: 41, label: 'İade ürün mağazaya ulaşmadı' },
] as const;

export type N11ClaimRejectReasonId = (typeof N11_CLAIM_REJECT_REASONS)[number]['id'];

export function isN11ClaimRejectReasonId(value: unknown): value is N11ClaimRejectReasonId {
  return (
    typeof value === 'number' &&
    N11_CLAIM_REJECT_REASONS.some((reason) => reason.id === value)
  );
}

export type N11OrderAction = 'approve' | 'cargo' | 'cancel';

/** Actions shown on the n11 order card for the current local order status. */
export function n11OrderActions(status: OrderStatus): readonly N11OrderAction[] {
  if (status === 'created') {
    return ['approve', 'cargo'];
  }
  if (status === 'picking' || status === 'invoiced') {
    return ['cargo', 'cancel'];
  }
  if (status === 'shipped' || status === 'undelivered' || status === 'delivered') {
    return ['cargo'];
  }
  return [];
}

/** Validates partial cancel quantity: whole integer in 1..max (capped at 10000). */
export function validateN11CancelQuantity(
  text: string,
  max: number,
): { ok: true; quantity: number } | { ok: false; error: string } {
  if (!Number.isInteger(max) || max < 1) {
    return { ok: false, error: 'İptal edilebilir adet bulunamadı.' };
  }
  const limit = Math.min(max, 10_000);
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `İptal adedi 1 ile ${limit} arasında tam sayı olmalıdır.`,
    };
  }
  const quantity = Number(trimmed);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > limit) {
    return {
      ok: false,
      error: `İptal adedi 1 ile ${limit} arasında tam sayı olmalıdır.`,
    };
  }
  return { ok: true, quantity };
}

/** Claim rejection note must be 1-500 characters after trimming. */
export function isValidN11ClaimRejectNote(note: string): boolean {
  const len = note.trim().length;
  return len >= 1 && len <= 500;
}

/** Formats YYYY-MM-DD as GG.AA.YYYY without timezone shifting. */
export function formatN11Date(date: string | null): string | null {
  if (!date) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  return `${match[3]}.${match[2]}.${match[1]}`;
}
