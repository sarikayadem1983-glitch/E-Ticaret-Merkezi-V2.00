/**
 * PRF-02: order-level and grouped profitability engine (pure, Prisma.Decimal).
 *
 * Rules (docs/PROFIT_ENGINE.md §3, §7):
 * - Cancelled & unsupplied orders are excluded (0 revenue, 0 profit).
 * - Actual returns (order.status === 'returned' or approved OrderReturn items) reduce net
 *   sold units and incur actual return shipping cost; expectedReturn / expectedPenalty are
 *   NOT applied on orders (forecast only).
 * - Commissions are estimated from override → category → profile until STL-01/02 settlements.
 * - Purchase cost uses current `product_variants.purchase_cost` when currencies match; missing
 *   or mismatched currency costs are counted in `missingCostItems` and treated as 0.
 * - Currencies are never added together in grouped reports.
 */
import { Prisma } from '../../generated/prisma/client.js';
import {
  type Amount,
  type CostProfile,
  type ListingOverrides,
  shippingForDesi,
} from './profit-calc.js';

type Decimal = Prisma.Decimal;
const D = (v: Amount) =>
  v instanceof Prisma.Decimal ? v : new Prisma.Decimal(v);
const ZERO = new Prisma.Decimal(0);
const ROUND = Prisma.Decimal.ROUND_HALF_UP;
const r2 = (d: Decimal) => d.toDecimalPlaces(2, ROUND);

export const PROFIT_EXCLUDED_STATUSES = ['cancelled', 'unsupplied'] as const;
const EXCLUDED_SET = new Set<string>(PROFIT_EXCLUDED_STATUSES);

const isSet = (v: Amount | null | undefined): v is Amount =>
  v !== null && v !== undefined && v !== '';

export interface OrderProfitLineInput {
  id: string;
  variantId: string | null;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  discount: string;
  lineTotal: string;
}

export interface OrderProfitInput {
  id: string;
  companyId: string;
  channel: string;
  status: string;
  currency: string;
  discountTotal: string;
  orderedAt: Date;
  items: readonly OrderProfitLineInput[];
  approvedReturns: readonly { orderItemId: string; quantity: number }[];
}

export interface VariantCostSnapshot {
  categoryId: string | null;
  desi: string | null;
  purchaseCost: string | null;
  costCurrency: string | null;
}

export interface OrderProfitContext {
  profile: CostProfile;
  profileSource: 'profile' | 'default';
  variantCosts: ReadonlyMap<string, VariantCostSnapshot>;
  /** Effective commission % by categoryId for this order's channel & orderedAt. */
  categoryCommissions: ReadonlyMap<string, string>;
  /** Active listing overrides by variantId for this order's channel. */
  listingOverrides: ReadonlyMap<string, ListingOverrides>;
}

export interface OrderItemProfitResult {
  orderItemId: string;
  variantId: string | null;
  sku: string;
  name: string;
  quantity: number;
  returnedQuantity: number;
  netQuantity: number;
  grossRevenue: string;
  returnedRevenue: string;
  netRevenue: string;
  commissionCost: string;
  paymentCommissionCost: string;
  transactionFeeCost: string;
  shippingCost: string;
  lowAmountSurchargeCost: string;
  packagingCost: string;
  storageCost: string;
  adShareCost: string;
  productCost: string;
  returnCost: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCost: boolean;
}

export interface OrderProfitResult {
  orderId: string;
  companyId: string;
  channel: string;
  status: string;
  currency: string;
  orderedAt: Date;
  excluded: boolean;
  profileSource: 'profile' | 'default';
  commissionEstimated: true;
  costBasis: 'current_purchase_cost';
  units: number;
  returnedUnits: number;
  grossRevenue: string;
  returnedRevenue: string;
  orderDiscount: string;
  netRevenue: string;
  productCost: string;
  commissionCost: string;
  shippingCost: string;
  returnCost: string;
  otherCost: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  unlinkedItems: number;
  items: OrderItemProfitResult[];
}

export function calculateOrderProfit(
  order: OrderProfitInput,
  ctx: OrderProfitContext,
): OrderProfitResult {
  if (EXCLUDED_SET.has(order.status)) {
    return {
      orderId: order.id,
      companyId: order.companyId,
      channel: order.channel,
      status: order.status,
      currency: order.currency,
      orderedAt: order.orderedAt,
      excluded: true,
      profileSource: ctx.profileSource,
      commissionEstimated: true,
      costBasis: 'current_purchase_cost',
      units: 0,
      returnedUnits: 0,
      grossRevenue: '0.00',
      returnedRevenue: '0.00',
      orderDiscount: '0.00',
      netRevenue: '0.00',
      productCost: '0.00',
      commissionCost: '0.00',
      shippingCost: '0.00',
      returnCost: '0.00',
      otherCost: '0.00',
      totalCost: '0.00',
      netProfit: '0.00',
      marginPct: '0.00',
      missingCostItems: 0,
      unlinkedItems: 0,
      items: [],
    };
  }

  const returnedByItem = new Map<string, number>();
  for (const r of order.approvedReturns) {
    returnedByItem.set(
      r.orderItemId,
      (returnedByItem.get(r.orderItemId) ?? 0) + r.quantity,
    );
  }

  const p = ctx.profile;
  const threshold = D(p.lowAmountThreshold);
  const surcharge = D(p.lowAmountSurcharge);

  const items: OrderItemProfitResult[] = [];
  let units = 0;
  let returnedUnits = 0;
  let grossRevenue = ZERO;
  let returnedRevenue = ZERO;
  let netLineRevenueSum = ZERO;
  let productCostSum = ZERO;
  let commissionCostSum = ZERO;
  let shippingCostSum = ZERO;
  let returnCostSum = ZERO;
  let otherCostSum = ZERO;
  let totalCostSum = ZERO;
  let missingCostItems = 0;
  let unlinkedItems = 0;

  for (const line of order.items) {
    const qty = line.quantity;
    const rawReturned =
      order.status === 'returned'
        ? qty
        : Math.min(qty, returnedByItem.get(line.id) ?? 0);
    const netQty = Math.max(0, qty - rawReturned);

    const lineGross = r2(D(line.lineTotal));
    const lineReturned =
      rawReturned === 0
        ? ZERO
        : rawReturned >= qty
          ? lineGross
          : r2(lineGross.mul(rawReturned).div(qty));
    const lineNetRev = lineGross.minus(lineReturned);

    const snap = line.variantId
      ? ctx.variantCosts.get(line.variantId)
      : undefined;
    const overrides = line.variantId
      ? (ctx.listingOverrides.get(line.variantId) ?? {})
      : {};
    const desi = snap?.desi ? D(snap.desi) : ZERO;
    const defaultShip = shippingForDesi(p.shippingBrackets, desi);

    const catPct = snap?.categoryId
      ? ctx.categoryCommissions.get(snap.categoryId)
      : undefined;
    const commissionPct = isSet(overrides.commissionPct)
      ? D(overrides.commissionPct)
      : isSet(catPct)
        ? D(catPct)
        : D(p.commissionPct);
    const paymentPct = isSet(overrides.paymentCommissionPct)
      ? D(overrides.paymentCommissionPct)
      : D(p.paymentCommissionPct);

    const unitTxn = isSet(overrides.transactionFee)
      ? D(overrides.transactionFee)
      : D(p.transactionFee);
    const unitShip = isSet(overrides.shipping)
      ? D(overrides.shipping)
      : defaultShip;
    const unitEffectiveSale = netQty > 0 ? lineNetRev.div(netQty) : ZERO;
    const unitLowAmt = isSet(overrides.lowAmountSurcharge)
      ? D(overrides.lowAmountSurcharge)
      : surcharge.gt(0) &&
          unitEffectiveSale.gt(0) &&
          unitEffectiveSale.lt(threshold)
        ? surcharge
        : ZERO;
    const unitPack = isSet(overrides.packaging)
      ? D(overrides.packaging)
      : D(p.packagingFee);
    const unitStorage = isSet(overrides.storage)
      ? D(overrides.storage)
      : D(p.storageFee);
    const unitAd = isSet(overrides.adShare)
      ? D(overrides.adShare)
      : D(p.adShare);

    const hasValidCost =
      snap?.purchaseCost !== null &&
      snap?.purchaseCost !== undefined &&
      snap.costCurrency === order.currency;
    const unitProductCost = hasValidCost ? D(snap.purchaseCost!) : ZERO;
    const missingCost = netQty > 0 && !hasValidCost;
    if (missingCost) {
      missingCostItems++;
      if (line.variantId === null) unlinkedItems++;
    }

    const commissionCost =
      netQty > 0 ? r2(lineNetRev.mul(commissionPct).div(100)) : ZERO;
    const paymentCommissionCost =
      netQty > 0 ? r2(lineNetRev.mul(paymentPct).div(100)) : ZERO;
    const transactionFeeCost = netQty > 0 ? r2(unitTxn.mul(netQty)) : ZERO;
    const shippingCost = netQty > 0 ? r2(unitShip.mul(netQty)) : ZERO;
    const lowAmountSurchargeCost =
      netQty > 0 ? r2(unitLowAmt.mul(netQty)) : ZERO;
    const packagingCost = netQty > 0 ? r2(unitPack.mul(netQty)) : ZERO;
    const storageCost = netQty > 0 ? r2(unitStorage.mul(netQty)) : ZERO;
    const adShareCost = netQty > 0 ? r2(unitAd.mul(netQty)) : ZERO;
    const productCost = netQty > 0 ? r2(unitProductCost.mul(netQty)) : ZERO;

    const unitReturnShip = isSet(p.returnShippingFee)
      ? D(p.returnShippingFee)
      : defaultShip;
    const returnCost =
      rawReturned > 0 ? r2(unitReturnShip.mul(rawReturned)) : ZERO;

    const lineOther = paymentCommissionCost
      .plus(transactionFeeCost)
      .plus(lowAmountSurchargeCost)
      .plus(packagingCost)
      .plus(storageCost)
      .plus(adShareCost);
    const lineTotalCost = commissionCost
      .plus(shippingCost)
      .plus(productCost)
      .plus(returnCost)
      .plus(lineOther);
    const lineNetProfit = lineNetRev.minus(lineTotalCost);
    const lineMargin = lineNetRev.gt(0)
      ? r2(lineNetProfit.div(lineNetRev).mul(100))
      : ZERO;

    units += netQty;
    returnedUnits += rawReturned;
    grossRevenue = grossRevenue.plus(lineGross);
    returnedRevenue = returnedRevenue.plus(lineReturned);
    netLineRevenueSum = netLineRevenueSum.plus(lineNetRev);
    productCostSum = productCostSum.plus(productCost);
    commissionCostSum = commissionCostSum.plus(commissionCost);
    shippingCostSum = shippingCostSum.plus(shippingCost);
    returnCostSum = returnCostSum.plus(returnCost);
    otherCostSum = otherCostSum.plus(lineOther);
    totalCostSum = totalCostSum.plus(lineTotalCost);

    items.push({
      orderItemId: line.id,
      variantId: line.variantId,
      sku: line.sku,
      name: line.name,
      quantity: qty,
      returnedQuantity: rawReturned,
      netQuantity: netQty,
      grossRevenue: lineGross.toFixed(2),
      returnedRevenue: lineReturned.toFixed(2),
      netRevenue: lineNetRev.toFixed(2),
      commissionCost: commissionCost.toFixed(2),
      paymentCommissionCost: paymentCommissionCost.toFixed(2),
      transactionFeeCost: transactionFeeCost.toFixed(2),
      shippingCost: shippingCost.toFixed(2),
      lowAmountSurchargeCost: lowAmountSurchargeCost.toFixed(2),
      packagingCost: packagingCost.toFixed(2),
      storageCost: storageCost.toFixed(2),
      adShareCost: adShareCost.toFixed(2),
      productCost: productCost.toFixed(2),
      returnCost: returnCost.toFixed(2),
      totalCost: lineTotalCost.toFixed(2),
      netProfit: lineNetProfit.toFixed(2),
      marginPct: lineMargin.toFixed(2),
      missingCost,
    });
  }

  const allReturned = units === 0 && returnedUnits > 0;
  const orderDiscount = allReturned ? ZERO : r2(D(order.discountTotal));
  const netRevenue = netLineRevenueSum.minus(orderDiscount);
  const netProfit = netRevenue.minus(totalCostSum);
  const marginPct = netRevenue.gt(0)
    ? r2(netProfit.div(netRevenue).mul(100))
    : ZERO;

  return {
    orderId: order.id,
    companyId: order.companyId,
    channel: order.channel,
    status: order.status,
    currency: order.currency,
    orderedAt: order.orderedAt,
    excluded: false,
    profileSource: ctx.profileSource,
    commissionEstimated: true,
    costBasis: 'current_purchase_cost',
    units,
    returnedUnits,
    grossRevenue: grossRevenue.toFixed(2),
    returnedRevenue: returnedRevenue.toFixed(2),
    orderDiscount: orderDiscount.toFixed(2),
    netRevenue: netRevenue.toFixed(2),
    productCost: productCostSum.toFixed(2),
    commissionCost: commissionCostSum.toFixed(2),
    shippingCost: shippingCostSum.toFixed(2),
    returnCost: returnCostSum.toFixed(2),
    otherCost: otherCostSum.toFixed(2),
    totalCost: totalCostSum.toFixed(2),
    netProfit: netProfit.toFixed(2),
    marginPct: marginPct.toFixed(2),
    missingCostItems,
    unlinkedItems,
    items,
  };
}

export type ProfitGroupBy = 'day' | 'channel' | 'product';

export interface ProfitReportRow {
  key: string;
  label: string;
  currency: string;
  orders: number;
  units: number;
  returnedUnits: number;
  grossRevenue: string;
  returnedRevenue: string;
  netRevenue: string;
  productCost: string;
  commissionCost: string;
  shippingCost: string;
  returnCost: string;
  otherCost: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  unlinkedItems: number;
}

export interface ProfitReportTotal {
  currency: string;
  orders: number;
  units: number;
  returnedUnits: number;
  netRevenue: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  unlinkedItems: number;
}

/** Formats a UTC instant as an Istanbul (UTC+3) YYYY-MM-DD calendar day. */
export function istanbulDay(date: Date): string {
  const shifted = new Date(date.getTime() + 3 * 3600_000);
  return shifted.toISOString().slice(0, 10);
}

interface Bucket {
  key: string;
  label: string;
  currency: string;
  orderIds: Set<string>;
  units: number;
  returnedUnits: number;
  grossRevenue: Decimal;
  returnedRevenue: Decimal;
  netRevenue: Decimal;
  productCost: Decimal;
  commissionCost: Decimal;
  shippingCost: Decimal;
  returnCost: Decimal;
  otherCost: Decimal;
  totalCost: Decimal;
  netProfit: Decimal;
  missingCostItems: number;
  unlinkedItems: number;
}

function getBucket(
  map: Map<string, Bucket>,
  key: string,
  label: string,
  currency: string,
): Bucket {
  const id = `${key}\0${currency}`;
  let b = map.get(id);
  if (!b) {
    b = {
      key,
      label,
      currency,
      orderIds: new Set(),
      units: 0,
      returnedUnits: 0,
      grossRevenue: ZERO,
      returnedRevenue: ZERO,
      netRevenue: ZERO,
      productCost: ZERO,
      commissionCost: ZERO,
      shippingCost: ZERO,
      returnCost: ZERO,
      otherCost: ZERO,
      totalCost: ZERO,
      netProfit: ZERO,
      missingCostItems: 0,
      unlinkedItems: 0,
    };
    map.set(id, b);
  }
  return b;
}

export function buildProfitReport(
  results: readonly OrderProfitResult[],
  groupBy: ProfitGroupBy,
): { rows: ProfitReportRow[]; totals: ProfitReportTotal[] } {
  const buckets = new Map<string, Bucket>();
  const totalsMap = new Map<string, Bucket>();

  for (const r of results) {
    if (r.excluded) continue;

    const tot = getBucket(totalsMap, r.currency, r.currency, r.currency);
    tot.orderIds.add(r.orderId);
    tot.units += r.units;
    tot.returnedUnits += r.returnedUnits;
    tot.grossRevenue = tot.grossRevenue.plus(D(r.grossRevenue));
    tot.returnedRevenue = tot.returnedRevenue.plus(D(r.returnedRevenue));
    tot.netRevenue = tot.netRevenue.plus(D(r.netRevenue));
    tot.productCost = tot.productCost.plus(D(r.productCost));
    tot.commissionCost = tot.commissionCost.plus(D(r.commissionCost));
    tot.shippingCost = tot.shippingCost.plus(D(r.shippingCost));
    tot.returnCost = tot.returnCost.plus(D(r.returnCost));
    tot.otherCost = tot.otherCost.plus(D(r.otherCost));
    tot.totalCost = tot.totalCost.plus(D(r.totalCost));
    tot.netProfit = tot.netProfit.plus(D(r.netProfit));
    tot.missingCostItems += r.missingCostItems;
    tot.unlinkedItems += r.unlinkedItems;

    if (groupBy === 'product') {
      for (const item of r.items) {
        const b = getBucket(buckets, item.sku, item.name, r.currency);
        b.orderIds.add(r.orderId);
        b.units += item.netQuantity;
        b.returnedUnits += item.returnedQuantity;
        b.grossRevenue = b.grossRevenue.plus(D(item.grossRevenue));
        b.returnedRevenue = b.returnedRevenue.plus(D(item.returnedRevenue));
        b.netRevenue = b.netRevenue.plus(D(item.netRevenue));
        b.productCost = b.productCost.plus(D(item.productCost));
        b.commissionCost = b.commissionCost.plus(D(item.commissionCost));
        b.shippingCost = b.shippingCost.plus(D(item.shippingCost));
        b.returnCost = b.returnCost.plus(D(item.returnCost));
        const itemOther = D(item.paymentCommissionCost)
          .plus(D(item.transactionFeeCost))
          .plus(D(item.lowAmountSurchargeCost))
          .plus(D(item.packagingCost))
          .plus(D(item.storageCost))
          .plus(D(item.adShareCost));
        b.otherCost = b.otherCost.plus(itemOther);
        b.totalCost = b.totalCost.plus(D(item.totalCost));
        b.netProfit = b.netProfit.plus(D(item.netProfit));
        if (item.missingCost) {
          b.missingCostItems++;
          if (item.variantId === null) b.unlinkedItems++;
        }
      }
    } else {
      const key =
        groupBy === 'day' ? istanbulDay(r.orderedAt) : r.channel;
      const b = getBucket(buckets, key, key, r.currency);
      b.orderIds.add(r.orderId);
      b.units += r.units;
      b.returnedUnits += r.returnedUnits;
      b.grossRevenue = b.grossRevenue.plus(D(r.grossRevenue));
      b.returnedRevenue = b.returnedRevenue.plus(D(r.returnedRevenue));
      b.netRevenue = b.netRevenue.plus(D(r.netRevenue));
      b.productCost = b.productCost.plus(D(r.productCost));
      b.commissionCost = b.commissionCost.plus(D(r.commissionCost));
      b.shippingCost = b.shippingCost.plus(D(r.shippingCost));
      b.returnCost = b.returnCost.plus(D(r.returnCost));
      b.otherCost = b.otherCost.plus(D(r.otherCost));
      b.totalCost = b.totalCost.plus(D(r.totalCost));
      b.netProfit = b.netProfit.plus(D(r.netProfit));
      b.missingCostItems += r.missingCostItems;
      b.unlinkedItems += r.unlinkedItems;
    }
  }

  const rows: ProfitReportRow[] = [...buckets.values()]
    .sort((a, b) =>
      groupBy === 'day'
        ? a.key.localeCompare(b.key) || a.currency.localeCompare(b.currency)
        : b.netProfit.comparedTo(a.netProfit) || a.key.localeCompare(b.key),
    )
    .map((b) => ({
      key: b.key,
      label: b.label,
      currency: b.currency,
      orders: b.orderIds.size,
      units: b.units,
      returnedUnits: b.returnedUnits,
      grossRevenue: b.grossRevenue.toFixed(2),
      returnedRevenue: b.returnedRevenue.toFixed(2),
      netRevenue: b.netRevenue.toFixed(2),
      productCost: b.productCost.toFixed(2),
      commissionCost: b.commissionCost.toFixed(2),
      shippingCost: b.shippingCost.toFixed(2),
      returnCost: b.returnCost.toFixed(2),
      otherCost: b.otherCost.toFixed(2),
      totalCost: b.totalCost.toFixed(2),
      netProfit: b.netProfit.toFixed(2),
      marginPct: b.netRevenue.gt(0)
        ? r2(b.netProfit.div(b.netRevenue).mul(100)).toFixed(2)
        : '0.00',
      missingCostItems: b.missingCostItems,
      unlinkedItems: b.unlinkedItems,
    }));

  const totals: ProfitReportTotal[] = [...totalsMap.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((t) => ({
      currency: t.currency,
      orders: t.orderIds.size,
      units: t.units,
      returnedUnits: t.returnedUnits,
      netRevenue: t.netRevenue.toFixed(2),
      totalCost: t.totalCost.toFixed(2),
      netProfit: t.netProfit.toFixed(2),
      marginPct: t.netRevenue.gt(0)
        ? r2(t.netProfit.div(t.netRevenue).mul(100)).toFixed(2)
        : '0.00',
      missingCostItems: t.missingCostItems,
      unlinkedItems: t.unlinkedItems,
    }));

  return { rows, totals };
}
