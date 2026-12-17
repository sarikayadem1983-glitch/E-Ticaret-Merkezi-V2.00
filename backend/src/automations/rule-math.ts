import { Decimal, money } from '../catalog/pricing.js';

/** Bounds of a rule's percent on the list price; also a database CHECK. */
export const MIN_PERCENT = -50;
export const MAX_PERCENT = 100;
/** Signed percent string with at most 2 decimals, within the bounds above. */
export const PERCENT_PATTERN =
  /^(-(50(\.0{1,2})?|([1-4]?\d)(\.\d{1,2})?)|100(\.0{1,2})?|([1-9]?\d)(\.\d{1,2})?)$/;
/** A target further than this factor from the current channel price is not proposed. */
export const MAX_PRICE_FACTOR = 2;
/** NUMERIC(12,2). */
const MAX_AMOUNT = '9999999999.99';

export type StockOperator = 'lte' | 'gte';
export interface Price {
  amount: string;
  currency: string;
}
export type Proposal =
  { amount: string } | { skip: 'unchanged' | 'guard' | 'currency' };

export const stockMatches = (
  operator: StockOperator,
  threshold: number,
  available: number,
): boolean =>
  operator === 'lte' ? available <= threshold : available >= threshold;

/**
 * Target channel price = list price × (1 + percent / 100), rounded half-up to
 * kuruş. The list price is the base and is never changed, so evaluating again
 * does not compound.
 */
export function proposePrice(
  list: Price,
  current: Price | null,
  percent: string,
): Proposal {
  if (list.currency !== 'TRY' || (current && current.currency !== 'TRY')) {
    return { skip: 'currency' };
  }
  const pct = new Decimal(percent);
  if (pct.lt(MIN_PERCENT) || pct.gt(MAX_PERCENT)) return { skip: 'guard' };
  const target = new Decimal(list.amount)
    .times(pct.plus(100))
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (target.lte(0) || target.gt(MAX_AMOUNT)) return { skip: 'guard' };
  if (current) {
    const now = new Decimal(current.amount);
    if (target.eq(now)) return { skip: 'unchanged' };
    if (
      target.gt(now.times(MAX_PRICE_FACTOR)) ||
      target.times(MAX_PRICE_FACTOR).lt(now)
    ) {
      return { skip: 'guard' };
    }
  }
  return { amount: money(target) };
}
