import { bff, errorMessage } from '@/lib/api';
import { LIST_CHANNEL } from '@/lib/money';
import type { Product } from '@/lib/types';

export interface BulkFailure {
  label: string;
  message: string;
}

export interface BulkResult {
  ok: number;
  failed: BulkFailure[];
}

export const productLabel = (p: Product): string => p.variants[0]?.sku ?? p.name;

/** One item at a time: every write is audited and permission-checked by the backend. */
export async function runSequential<T>(
  items: T[],
  label: (item: T) => string,
  fn: (item: T) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
): Promise<BulkResult> {
  const result: BulkResult = { ok: 0, failed: [] };
  for (const [i, item] of items.entries()) {
    try {
      await fn(item);
      result.ok += 1;
    } catch (e) {
      result.failed.push({ label: label(item), message: errorMessage(e) });
    }
    onProgress?.(i + 1, items.length);
  }
  return result;
}

// Up to 8 integer digits: cents times basis points stays below 2^53, so plain numbers are exact.
const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

/** "199.9" -> 19990 cents; null when not a valid amount. */
export function toCents(amount: string): number | null {
  if (!AMOUNT.test(amount)) return null;
  const [i, f = ''] = amount.split('.');
  return Number(i) * 100 + Number(f.padEnd(2, '0'));
}

export function fromCents(cents: number): string {
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return cents < 0 ? `-${s}` : s;
}

/**
 * Raises or lowers an amount by a percentage (basis points keep it exact), rounding
 * half up to the kuruş. Null when the input is invalid or the result is not positive.
 */
export function applyPercent(amount: string, pct: string): string | null {
  const cents = toCents(amount);
  const m = /^(-?)(\d{1,3})(\.\d{1,2})?$/.exec(pct);
  if (cents === null || !m) return null;
  const bp = Number(m[2]) * 100 + Number((m[3] ?? '').slice(1).padEnd(2, '0') || '0');
  const signed = m[1] === '-' ? -bp : bp;
  const next = Math.floor((cents * (10_000 + signed) + 5_000) / 10_000);
  return next > 0 ? fromCents(next) : null;
}

/** Purchase cost plus a target percent of the cost; null without a valid cost. */
export function priceFromTarget(cost: string | null, targetPct: string): string | null {
  return cost === null ? null : applyPercent(cost, targetPct);
}

export type PriceChange =
  | { mode: 'set'; amount: string }
  | { mode: 'percent'; pct: string }
  | { mode: 'target'; pct: string };

/** The new list price of a variant, or null when it cannot be computed (kept as skipped). */
export function newListPrice(current: string | null, change: PriceChange): string | null {
  if (change.mode === 'set') return toCents(change.amount) ? change.amount : null;
  if (change.mode === 'target') return null;
  return current === null ? null : applyPercent(current, change.pct);
}

export async function bulkSetPrice(products: Product[], change: PriceChange, onProgress?: (d: number, t: number) => void) {
  const variants = products.flatMap((p) => p.variants.map((v) => ({ p, v })));
  return runSequential(
    variants,
    ({ v }) => v.sku,
    async ({ p, v }) => {
      const list = v.prices.find((x) => x.channel === LIST_CHANNEL);
      let amount: string | null;
      if (change.mode === 'target') {
        const cost = await bff<{ data: { amount: string } | null }>(
          `products/${p.id}/variants/${v.id}/cost`,
        );
        if (!cost.data) throw new Error('Alış maliyeti yok');
        amount = priceFromTarget(cost.data.amount, change.pct);
      } else {
        amount = newListPrice(list?.amount ?? null, change);
      }
      if (amount === null) throw new Error('Liste fiyatı yok veya hesaplanamadı');
      await bff(`products/${p.id}/variants/${v.id}/prices/${LIST_CHANNEL}`, {
        method: 'PUT',
        body: { amount, currency: list?.currency ?? 'TRY' },
      });
    },
    onProgress,
  );
}

export const bulkSetCategory = (
  products: Product[],
  categoryId: string | null,
  onProgress?: (d: number, t: number) => void,
) =>
  runSequential(products, productLabel, async (p) => {
    await bff(`products/${p.id}`, { method: 'PATCH', body: { categoryId } });
  }, onProgress);

export const DESI = /^\d{1,6}(\.\d{1,2})?$/;

export async function bulkSetDesi(products: Product[], desi: string | null, onProgress?: (d: number, t: number) => void) {
  const variants = products.flatMap((p) => p.variants.map((v) => ({ p, v })));
  return runSequential(
    variants,
    ({ v }) => v.sku,
    async ({ p, v }) => {
      await bff(`products/${p.id}/variants/${v.id}`, { method: 'PATCH', body: { desi } });
    },
    onProgress,
  );
}

export const bulkDelete = (products: Product[], onProgress?: (d: number, t: number) => void) =>
  runSequential(products, productLabel, async (p) => {
    await bff(`products/${p.id}`, { method: 'DELETE' });
  }, onProgress);
