import { Prisma } from '../generated/prisma/client.js';
import { EXCLUDED_STATUSES } from './sales-report.js';

export type AnalyticsGranularity = 'day' | 'month';

export interface AnalyticsOrderInput {
  id: string;
  channel: string;
  status: string;
  currency: string;
  total: Prisma.Decimal | string | number;
  orderedAt: Date;
  customerId: string | null;
}

export interface ChannelComparisonRow {
  channel: string;
  currency: string;
  orders: number;
  returnedOrders: number;
  returnRatePct: string;
  revenue: string;
  averageOrderValue: string;
  revenueSharePct: string;
}

export interface TrendPoint {
  period: string;
  currency: string;
  orders: number;
  revenue: string;
  growthPct: string | null;
}

export interface CohortRetentionPoint {
  monthOffset: number;
  activeCustomers: number;
  retentionPct: string;
}

export interface CohortRow {
  cohortMonth: string;
  cohortSize: number;
  repeatCustomers: number;
  repeatRatePct: string;
  retention: CohortRetentionPoint[];
}

export interface AnalyticsSummary {
  totalOrders: number;
  returnedOrders: number;
  overallReturnRatePct: string;
  activeChannels: number;
  identifiedCustomers: number;
  repeatCustomers: number;
  repeatCustomerRatePct: string;
  totalsByCurrency: Array<{
    currency: string;
    orders: number;
    revenue: string;
    averageOrderValue: string;
  }>;
}

export interface AdvancedAnalyticsReport {
  channels: ChannelComparisonRow[];
  trend: TrendPoint[];
  cohorts: CohortRow[];
  summary: AnalyticsSummary;
}

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);
const EXCLUDED = new Set<string>(EXCLUDED_STATUSES);

function round2(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function pct(
  part: Prisma.Decimal | number,
  total: Prisma.Decimal | number,
): string {
  const t = new Prisma.Decimal(total);
  if (t.lte(ZERO)) return '0.00';
  return round2(new Prisma.Decimal(part).mul(HUNDRED).div(t)).toFixed(2);
}

/** Built once: creating a formatter per order dominated large reports. */
const ISTANBUL_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function istanbulDateStr(d: Date): string {
  return ISTANBUL_DAY.format(d);
}

function monthDiff(startYm: string, endYm: string): number {
  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  return (ey - sy) * 12 + (em - sm);
}

/**
 * Pure Decimal analytics engine (RPT-04): channel comparison, period trend with growth %,
 * and customer retention cohorts. Excluded statuses (cancelled/unsupplied) are ignored.
 */
export function buildAdvancedAnalytics(
  rawOrders: AnalyticsOrderInput[],
  granularity: AnalyticsGranularity = 'day',
): AdvancedAnalyticsReport {
  const orders = rawOrders.filter((o) => !EXCLUDED.has(o.status));

  // 1. Totals per currency + Channel comparison
  const currencyTotals = new Map<
    string,
    { orders: number; revenue: Prisma.Decimal }
  >();
  const channelBuckets = new Map<
    string,
    {
      channel: string;
      currency: string;
      orders: number;
      returnedOrders: number;
      revenue: Prisma.Decimal;
    }
  >();
  const trendBuckets = new Map<
    string,
    {
      period: string;
      currency: string;
      orders: number;
      revenue: Prisma.Decimal;
    }
  >();

  // Customer -> set of active YYYY-MM months & order count
  const customerMonths = new Map<string, Set<string>>();
  const customerOrderCount = new Map<string, number>();

  let totalReturned = 0;

  for (const o of orders) {
    const amount = new Prisma.Decimal(o.total);
    const isReturned = o.status === 'returned';
    if (isReturned) totalReturned++;

    const cTot = currencyTotals.get(o.currency) ?? { orders: 0, revenue: ZERO };
    cTot.orders++;
    cTot.revenue = cTot.revenue.plus(amount);
    currencyTotals.set(o.currency, cTot);

    const chKey = `${o.channel}::${o.currency}`;
    const ch = channelBuckets.get(chKey) ?? {
      channel: o.channel,
      currency: o.currency,
      orders: 0,
      returnedOrders: 0,
      revenue: ZERO,
    };
    ch.orders++;
    if (isReturned) ch.returnedOrders++;
    ch.revenue = ch.revenue.plus(amount);
    channelBuckets.set(chKey, ch);

    const dayStr = istanbulDateStr(o.orderedAt);
    const monthStr = dayStr.slice(0, 7);
    const period = granularity === 'month' ? monthStr : dayStr;
    const tKey = `${o.currency}::${period}`;
    const tb = trendBuckets.get(tKey) ?? {
      period,
      currency: o.currency,
      orders: 0,
      revenue: ZERO,
    };
    tb.orders++;
    tb.revenue = tb.revenue.plus(amount);
    trendBuckets.set(tKey, tb);

    if (o.customerId) {
      const months = customerMonths.get(o.customerId) ?? new Set<string>();
      months.add(monthStr);
      customerMonths.set(o.customerId, months);
      customerOrderCount.set(
        o.customerId,
        (customerOrderCount.get(o.customerId) ?? 0) + 1,
      );
    }
  }

  const channels: ChannelComparisonRow[] = Array.from(channelBuckets.values())
    .sort(
      (a, b) =>
        b.revenue.comparedTo(a.revenue) || a.channel.localeCompare(b.channel),
    )
    .map((ch) => {
      const currRev = currencyTotals.get(ch.currency)?.revenue ?? ZERO;
      const aov =
        ch.orders > 0 ? round2(ch.revenue.div(ch.orders)).toFixed(2) : '0.00';
      return {
        channel: ch.channel,
        currency: ch.currency,
        orders: ch.orders,
        returnedOrders: ch.returnedOrders,
        returnRatePct: pct(ch.returnedOrders, ch.orders),
        revenue: round2(ch.revenue).toFixed(2),
        averageOrderValue: aov,
        revenueSharePct: pct(ch.revenue, currRev),
      };
    });

  // 2. Trend sorted chronologically per currency with period-over-period growth %
  const trendRaw = Array.from(trendBuckets.values()).sort(
    (a, b) =>
      a.currency.localeCompare(b.currency) || a.period.localeCompare(b.period),
  );
  const prevByCurrency = new Map<string, Prisma.Decimal>();
  const trend: TrendPoint[] = trendRaw.map((t) => {
    const prev = prevByCurrency.get(t.currency);
    let growthPct: string | null = null;
    if (prev && prev.gt(ZERO)) {
      growthPct = round2(t.revenue.minus(prev).mul(HUNDRED).div(prev)).toFixed(
        2,
      );
    }
    prevByCurrency.set(t.currency, t.revenue);
    return {
      period: t.period,
      currency: t.currency,
      orders: t.orders,
      revenue: round2(t.revenue).toFixed(2),
      growthPct,
    };
  });

  // 3. Customer Cohorts (first order month -> monthly retention offsets)
  const cohortCustomers = new Map<string, string[]>();
  for (const [customerId, months] of customerMonths.entries()) {
    const sorted = Array.from(months).sort((a, b) => a.localeCompare(b));
    const firstMonth = sorted[0];
    const list = cohortCustomers.get(firstMonth) ?? [];
    list.push(customerId);
    cohortCustomers.set(firstMonth, list);
  }

  let totalRepeatCustomers = 0;
  for (const count of customerOrderCount.values()) {
    if (count >= 2) totalRepeatCustomers++;
  }

  const cohorts: CohortRow[] = Array.from(cohortCustomers.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cohortMonth, custIds]) => {
      const offsetCounts = new Map<number, number>();
      let repeatInCohort = 0;

      for (const cid of custIds) {
        if ((customerOrderCount.get(cid) ?? 0) >= 2) repeatInCohort++;
        const months = customerMonths.get(cid)!;
        for (const m of months) {
          const offset = monthDiff(cohortMonth, m);
          if (offset >= 0) {
            offsetCounts.set(offset, (offsetCounts.get(offset) ?? 0) + 1);
          }
        }
      }

      const retention: CohortRetentionPoint[] = Array.from(
        offsetCounts.entries(),
      )
        .sort(([a], [b]) => a - b)
        .map(([monthOffset, activeCustomers]) => ({
          monthOffset,
          activeCustomers,
          retentionPct: pct(activeCustomers, custIds.length),
        }));

      return {
        cohortMonth,
        cohortSize: custIds.length,
        repeatCustomers: repeatInCohort,
        repeatRatePct: pct(repeatInCohort, custIds.length),
        retention,
      };
    });

  const totalsByCurrency = Array.from(currencyTotals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, tot]) => ({
      currency,
      orders: tot.orders,
      revenue: round2(tot.revenue).toFixed(2),
      averageOrderValue:
        tot.orders > 0
          ? round2(tot.revenue.div(tot.orders)).toFixed(2)
          : '0.00',
    }));

  const uniqueChannels = new Set(orders.map((o) => o.channel)).size;
  const identifiedCustomers = customerMonths.size;

  return {
    channels,
    trend,
    cohorts,
    summary: {
      totalOrders: orders.length,
      returnedOrders: totalReturned,
      overallReturnRatePct: pct(totalReturned, orders.length),
      activeChannels: uniqueChannels,
      identifiedCustomers,
      repeatCustomers: totalRepeatCustomers,
      repeatCustomerRatePct: pct(totalRepeatCustomers, identifiedCustomers),
      totalsByCurrency,
    },
  };
}
