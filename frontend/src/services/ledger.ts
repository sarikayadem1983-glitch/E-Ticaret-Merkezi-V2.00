/**
 * Ön Muhasebe: elle gelir/gider kaydı. Gerçek API (`/api/v1/ledger`) istemcisi; kayıtlar
 * yalnız bu sistemde tutulur, hiçbir muhasebe sistemine gönderilmez.
 */
import { bff } from '@/lib/api';

export type LedgerType = 'EXPENSE' | 'INCOME';
export type LedgerCategory = 'GENERAL' | 'RETURN_SHIPPING';

export interface LedgerEntry {
  id: string;
  entryDate: string;
  description: string;
  type: LedgerType;
  category: LedgerCategory;
  orderRef: string | null;
  amount: number;
  createdAt: string;
}

export const LEDGER_KEY = ['ledger'] as const;

export const TYPE_LABEL: Record<LedgerType, string> = {
  EXPENSE: 'Gider',
  INCOME: 'Gelir',
};
export const CATEGORY_LABEL: Record<LedgerCategory, string> = {
  GENERAL: 'Genel',
  RETURN_SHIPPING: 'İade dönen kargo bedeli',
};

export const fetchLedger = () =>
  bff<{ data: LedgerEntry[]; returnShippingTotal: number }>('ledger');

export const createLedgerEntry = (body: {
  description: string;
  type: LedgerType;
  category: LedgerCategory;
  amount: number;
  orderRef?: string;
}) => bff<{ data: LedgerEntry }>('ledger', { method: 'POST', body });

export const removeLedgerEntry = (id: string) =>
  bff<void>(`ledger/${id}`, { method: 'DELETE' });

/** İade dönen kargo bedeli yalnız gider olabilir: tür gelire çevrilirse kategori genele döner. */
export function normalizeCategory(
  type: LedgerType,
  category: LedgerCategory,
): LedgerCategory {
  return type === 'INCOME' && category === 'RETURN_SHIPPING' ? 'GENERAL' : category;
}

/** Tutar kutusundaki metni sayıya çevirir (virgül veya nokta); geçersizse null. */
export function parseAmount(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 99_999_999.99 ? n : null;
}
