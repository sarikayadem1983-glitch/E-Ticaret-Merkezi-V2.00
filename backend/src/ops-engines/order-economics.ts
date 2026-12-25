/**
 * PH2-02: True Landed Cost and exception detection. Pure functions: no I/O, no clock reads
 * (callers pass `now`), money in decimal.js so rounding is exact.
 */
import { Prisma } from '../generated/prisma/client.js';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;
type DecimalValue = string | number | Decimal;

export type ExceptionType =
  | 'SLA_CRITICAL'
  | 'LOSS_ORDER'
  | 'MISSING_ADDRESS'
  | 'STOCK_CONFLICT'
  | 'RULE_FLAG';

export interface EconomicsInput {
  /** Amount the customer paid (VAT included). */
  amount: DecimalValue;
  /** Total purchase cost of all lines. */
  cogs: DecimalValue;
  /** Marketplace commission rate in percent (0..100). */
  commissionRatePct: DecimalValue;
  shippingCost: DecimalValue;
  packagingCost: DecimalValue;
  estimatedReturnCost: DecimalValue;
  acosCost: DecimalValue;
}

export interface Economics {
  commission: string;
  netProfit: string;
  /** Percent of the amount; null when the amount is not positive. */
  profitMargin: string | null;
}

const money = (v: DecimalValue) =>
  new Decimal(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export function calculateEconomics(i: EconomicsInput): Economics {
  const amount = new Decimal(i.amount);
  const commission = amount.mul(new Decimal(i.commissionRatePct).div(100));
  const cost = new Decimal(i.cogs)
    .plus(commission)
    .plus(i.shippingCost)
    .plus(i.packagingCost)
    .plus(i.estimatedReturnCost)
    .plus(i.acosCost);
  const net = amount.minus(cost);
  return {
    commission: money(commission).toFixed(2),
    netProfit: money(net).toFixed(2),
    profitMargin: amount.gt(0)
      ? money(net.div(amount).mul(100)).toFixed(2)
      : null,
  };
}

/** Estimated return shipping share: return rate (percent) of the shipping cost. */
export function estimatedReturnCost(
  shippingCost: DecimalValue,
  returnRatePct: DecimalValue,
): string {
  return money(
    new Decimal(shippingCost).mul(new Decimal(returnRatePct).div(100)),
  ).toFixed(2);
}

export interface ExceptionInput {
  netProfit: DecimalValue | null;
  slaDeadline: Date | null;
  /** Only an order that has not shipped can breach its SLA. */
  shipped: boolean;
  /** Cancelled orders are never exceptions. */
  cancelled: boolean;
  addressComplete: boolean | null;
}

export interface DetectedException {
  type: ExceptionType;
  note: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ISTANBUL_OFFSET = 3 * HOUR;

/** Ship-by deadline: 24 hours after order time, skipping Sunday (Istanbul, UTC+3). */
export function shipByDeadline(orderedAt: Date): Date {
  const ist = new Date(orderedAt.getTime() + ISTANBUL_OFFSET);
  if (ist.getUTCDay() === 0) {
    const tuesdayStart = Date.UTC(
      ist.getUTCFullYear(),
      ist.getUTCMonth(),
      ist.getUTCDate() + 2,
    );
    return new Date(tuesdayStart - ISTANBUL_OFFSET);
  }
  const deadline = orderedAt.getTime() + DAY;
  const endIst = new Date(deadline + ISTANBUL_OFFSET);
  if (endIst.getUTCDay() === 0) {
    const sundayStart = Date.UTC(
      endIst.getUTCFullYear(),
      endIst.getUTCMonth(),
      endIst.getUTCDate(),
    );
    if (endIst.getTime() > sundayStart) {
      return new Date(deadline + DAY);
    }
  }
  return new Date(deadline);
}

/** First match wins, ordered by urgency: SLA, missing address, loss. */
export function detectException(
  i: ExceptionInput,
  now: Date,
): DetectedException | null {
  if (i.cancelled) return null;
  if (!i.shipped && i.slaDeadline) {
    const left = i.slaDeadline.getTime() - now.getTime();
    if (left < HOUR)
      return {
        type: 'SLA_CRITICAL',
        note:
          left <= 0
            ? 'Kargo süresi geçti'
            : 'Kargo süresine 1 saatten az kaldı',
      };
  }
  if (!i.shipped && i.addressComplete === false)
    return {
      type: 'MISSING_ADDRESS',
      note: 'Adres eksik veya kapı numarası yok',
    };
  if (i.netProfit !== null && new Decimal(i.netProfit).lt(0))
    return { type: 'LOSS_ORDER', note: 'Net kâr sıfırın altında' };
  return null;
}

export interface SlaRadar {
  under1h: number;
  under4h: number;
  under8h: number;
  overdue: number;
}

/** Counts unshipped orders by time left. Buckets are cumulative: under4h includes under1h. */
export function slaRadar(
  orders: { slaDeadline: Date | null; shipped: boolean; cancelled: boolean }[],
  now: Date,
): SlaRadar {
  const r: SlaRadar = { under1h: 0, under4h: 0, under8h: 0, overdue: 0 };
  for (const o of orders) {
    if (o.shipped || o.cancelled || !o.slaDeadline) continue;
    const left = o.slaDeadline.getTime() - now.getTime();
    if (left <= 0) r.overdue += 1;
    if (left < 8 * HOUR) r.under8h += 1;
    if (left < 4 * HOUR) r.under4h += 1;
    if (left < HOUR) r.under1h += 1;
  }
  return r;
}

const EXCEPTION_RANK: Record<ExceptionType, number> = {
  SLA_CRITICAL: 0,
  STOCK_CONFLICT: 1,
  MISSING_ADDRESS: 2,
  LOSS_ORDER: 3,
  RULE_FLAG: 4,
};

/** Exception queue order: type urgency, then the earliest deadline, then the biggest loss. */
export function sortExceptions<
  T extends {
    exceptionType: ExceptionType;
    slaDeadline: Date | null;
    netProfit: string | null;
  },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const t = EXCEPTION_RANK[a.exceptionType] - EXCEPTION_RANK[b.exceptionType];
    if (t) return t;
    const da = a.slaDeadline?.getTime() ?? Infinity;
    const db = b.slaDeadline?.getTime() ?? Infinity;
    if (da !== db) return da - db;
    return new Decimal(a.netProfit ?? 0).comparedTo(
      new Decimal(b.netProfit ?? 0),
    );
  });
}
