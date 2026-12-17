import { Prisma } from '../generated/prisma/client.js';

/**
 * CMP-03: deterministic campaign advice. Pure: no database, no clock, no network.
 * Everything is advice text plus exact decimal numbers; nothing here changes a campaign,
 * a price or a budget. Missing data is reported as missing, never filled in.
 */
type Decimal = Prisma.Decimal;
const D = (v: string | number | Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);
const HUNDRED = D(100);
const ROUND_UP = Prisma.Decimal.ROUND_HALF_UP;
const ROUND_DOWN = Prisma.Decimal.ROUND_DOWN;
const money = (v: Decimal) => v.toFixed(2, ROUND_UP);

/** ROAS at or above this multiple of the break-even ROAS counts as clearly profitable. */
export const GROWTH_ROAS_FACTOR = D('1.5');
/** Suggested budget step when spend is clearly profitable. */
export const BUDGET_STEP = D('0.2');

export type AdviceDirection =
  | 'increase_budget'
  | 'decrease_budget'
  | 'keep_budget'
  | 'cap_discount'
  | 'no_data';

export interface AdviceItemInput {
  sku: string;
  name: string;
  originalAmount: string;
  campaignAmount: string;
  currency: string;
}

/** Profit of one SKU in the campaign window (a row of the PRF-02 product report). */
export interface AdviceProfitRow {
  sku: string;
  currency: string;
  units: number;
  netRevenue: string;
  totalCost: string;
  netProfit: string;
  missingCostItems: number;
}

export interface AdviceSpend {
  currency: string;
  amount: string;
}

export interface CampaignAdviceInput {
  campaignId: string;
  name: string;
  channel: string;
  /** Window of the numbers below, Istanbul days. */
  from: string;
  to: string;
  items: AdviceItemInput[];
  profitRows: AdviceProfitRow[];
  spend: AdviceSpend[];
}

export interface AdviceSuggestion {
  code: string;
  direction: AdviceDirection;
  level: 'info' | 'warning' | 'suggestion';
  message: string;
  currency: string | null;
  sku: string | null;
  numbers: Record<string, string>;
}

export interface CampaignAdvice {
  campaignId: string;
  name: string;
  channel: string;
  from: string;
  to: string;
  suggestions: AdviceSuggestion[];
}

const pct = (v: Decimal) => `%${v.toFixed(2, ROUND_DOWN)}`;

function sumBy<T>(rows: T[], pick: (r: T) => string): Decimal {
  return rows.reduce((acc, r) => acc.plus(D(pick(r))), ZERO);
}

export function adviseCampaign(input: CampaignAdviceInput): CampaignAdvice {
  const suggestions: AdviceSuggestion[] = [];
  const add = (s: Omit<AdviceSuggestion, 'currency' | 'sku'> & Partial<Pick<AdviceSuggestion, 'currency' | 'sku'>>) =>
    suggestions.push({ currency: null, sku: null, ...s });

  const itemSkus = new Set(input.items.map((i) => i.sku));
  const rows = input.profitRows.filter((r) => itemSkus.has(r.sku));
  const currencies = [
    ...new Set([...rows.map((r) => r.currency), ...input.spend.map((s) => s.currency)]),
  ].sort();

  if (rows.length === 0 && input.spend.length === 0) {
    add({
      code: 'NO_DATA',
      direction: 'no_data',
      level: 'info',
      message:
        'Bu kampanya için dönemde satış ve reklam harcaması verisi yok; öneri üretilmedi.',
      numbers: {},
    });
  }

  for (const currency of currencies) {
    const cRows = rows.filter((r) => r.currency === currency);
    const spendLines = input.spend.filter((s) => s.currency === currency);
    const hasSpend = spendLines.length > 0;
    const spend = sumBy(spendLines, (s) => s.amount);
    const units = cRows.reduce((a, r) => a + r.units, 0);
    const revenue = sumBy(cRows, (r) => r.netRevenue);
    const profit = sumBy(cRows, (r) => r.netProfit);
    const missing = cRows.reduce((a, r) => a + r.missingCostItems, 0);
    const base = { currency };

    if (missing > 0) {
      add({
        ...base,
        code: 'MISSING_COST',
        direction: 'no_data',
        level: 'warning',
        message: `${missing} kalemin maliyeti eksik; kâr olduğundan yüksek görünebilir. Eksik maliyetler girilene kadar bütçe artırma önerisi verilmez.`,
        numbers: { missingCostItems: String(missing) },
      });
    }

    // ---- budget ----
    if (!hasSpend) {
      add({
        ...base,
        code: 'NO_AD_SPEND',
        direction: 'no_data',
        level: 'info',
        message:
          'Bu kampanya için içe aktarılmış reklam harcaması yok; bütçe önerisi üretilmedi. Reklam harcamasını içe aktarın.',
        numbers: {},
      });
    } else if (units === 0) {
      add({
        ...base,
        code: 'SPEND_WITHOUT_SALES',
        direction: 'decrease_budget',
        level: 'warning',
        message: `Dönemde ${money(spend)} ${currency} reklam harcaması var ama kampanya ürünlerinde satış yok. Bütçeyi azaltmayı veya durdurmayı değerlendirin.`,
        numbers: { spend: money(spend), units: '0' },
      });
    } else {
      const afterAd = profit.minus(spend);
      const roas = spend.gt(ZERO) ? revenue.div(spend) : null;
      const numbers: Record<string, string> = {
        spend: money(spend),
        netRevenue: money(revenue),
        profitBeforeAds: money(profit),
        profitAfterAds: money(afterAd),
      };
      if (roas) numbers.roas = roas.toFixed(2, ROUND_UP);

      if (afterAd.lt(ZERO)) {
        // The most that can be spent without losing money is the profit before ads.
        const cap = profit.gt(ZERO) ? profit : ZERO;
        numbers.maxBreakEvenBudget = money(cap);
        add({
          ...base,
          code: 'BUDGET_DECREASE',
          direction: 'decrease_budget',
          level: 'suggestion',
          message: cap.gt(ZERO)
            ? `Reklam harcaması (${money(spend)} ${currency}) kampanya ürünlerinin reklam öncesi kârını (${money(profit)} ${currency}) aşıyor; reklam sonrası ${money(afterAd)} ${currency}. Bütçeyi en çok ${money(cap)} ${currency} ile sınırlamayı değerlendirin.`
            : `Kampanya ürünleri reklam öncesinde de kâr getirmiyor (${money(profit)} ${currency}); ${money(spend)} ${currency} reklam harcaması zararı büyütüyor. Bütçeyi durdurmayı değerlendirin.`,
          numbers,
        });
      } else {
        // Break-even ROAS: revenue / profit-before-ads. Spend can grow until profit hits zero.
        const breakEven = profit.gt(ZERO) ? revenue.div(profit) : null;
        if (breakEven) numbers.breakEvenRoas = breakEven.toFixed(2, ROUND_UP);
        const growth =
          roas !== null &&
          breakEven !== null &&
          roas.gte(breakEven.mul(GROWTH_ROAS_FACTOR));
        if (growth && missing === 0) {
          const next = spend.mul(D(1).plus(BUDGET_STEP));
          numbers.suggestedBudget = money(next);
          add({
            ...base,
            code: 'BUDGET_INCREASE',
            direction: 'increase_budget',
            level: 'suggestion',
            message: `Reklam getirisi (ROAS ${roas.toFixed(2, ROUND_UP)}) başabaş değerinin (${breakEven.toFixed(2, ROUND_UP)}) belirgin üstünde; reklam sonrası kâr ${money(afterAd)} ${currency}. Bütçeyi kademeli olarak (örn. ${money(next)} ${currency}) artırmayı değerlendirin.`,
            numbers,
          });
        } else {
          add({
            ...base,
            code: 'BUDGET_KEEP',
            direction: 'keep_budget',
            level: 'info',
            message: `Reklam sonrası kâr ${money(afterAd)} ${currency}; bütçeyi şimdilik değiştirmeyin.`,
            numbers,
          });
        }
      }
    }

    // ---- discount cap, per SKU ----
    for (const item of input.items) {
      if (item.currency !== currency) continue;
      const row = cRows.find((r) => r.sku === item.sku);
      const original = D(item.originalAmount);
      const campaign = D(item.campaignAmount);
      if (original.lte(ZERO)) continue;
      const actual = original.minus(campaign).div(original).mul(HUNDRED);
      if (!row || row.units <= 0) {
        add({
          ...base,
          sku: item.sku,
          code: 'DISCOUNT_NO_SALES',
          direction: 'no_data',
          level: 'info',
          message: `${item.sku}: dönemde satış yok; başabaş indirim oranı hesaplanamadı.`,
          numbers: { discountPct: actual.toFixed(2, ROUND_DOWN) },
        });
        continue;
      }
      if (row.missingCostItems > 0) continue; // already warned; the unit cost would be wrong
      const unitCost = D(row.totalCost).div(row.units);
      const maxPct = original.minus(unitCost).div(original).mul(HUNDRED);
      const numbers = {
        unitCost: money(unitCost),
        originalAmount: money(original),
        campaignAmount: money(campaign),
        discountPct: actual.toFixed(2, ROUND_DOWN),
        breakEvenDiscountPct: (maxPct.lt(ZERO) ? ZERO : maxPct).toFixed(2, ROUND_DOWN),
      };
      if (actual.gt(maxPct)) {
        add({
          ...base,
          sku: item.sku,
          code: 'DISCOUNT_CAP',
          direction: 'cap_discount',
          level: 'suggestion',
          message: maxPct.gt(ZERO)
            ? `${item.sku}: indirim ${pct(actual)}; birim maliyet ${money(unitCost)} ${currency} olduğundan başabaş oranı ${pct(maxPct)}. İndirimi bu orana veya altına çekmeyi değerlendirin (komisyon fiyata göre değişebilir; tahmindir).`
            : `${item.sku}: birim maliyet (${money(unitCost)} ${currency}) liste fiyatını (${money(original)} ${currency}) aşıyor; hiçbir indirim oranında kâr yok. Kampanyadan çıkarmayı değerlendirin.`,
          numbers,
        });
      }
    }
  }

  return {
    campaignId: input.campaignId,
    name: input.name,
    channel: input.channel,
    from: input.from,
    to: input.to,
    suggestions,
  };
}
