/**
 * PRF-01 adım 1: ürün/listeleme kâr hesabı (saf, şemasız). Kaynak: eski kâr-zarar motoru
 * `hesapla()` (docs/PROFIT_ENGINE.md §2), kalem sırası ve öncelik kuralları birebir.
 *
 * Farklar: tutarlar JS Number değil Prisma.Decimal; her kalem ROUND_HALF_UP 2 haneye yuvarlanır,
 * net kâr yuvarlanmış kalemlerin toplamıdır. Öncelik: listeleme özel değeri → (yalnız komisyonda)
 * kategori oranı → profil. Özel değer `null`/`undefined`/'' ise devralınır; `0` devralınmaz.
 */
import { Prisma } from '../../generated/prisma/client.js';

type Decimal = Prisma.Decimal;
export type Amount = string | number | Decimal;
const ROUND = Prisma.Decimal.ROUND_HALF_UP;

export class ProfitInputError extends Error {}

function toDecimal(value: Amount, field: string): Decimal {
  let d: Decimal;
  try {
    d = value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
  } catch {
    throw new ProfitInputError(`${field}: geçersiz sayı`);
  }
  if (!d.isFinite()) throw new ProfitInputError(`${field}: geçersiz sayı`);
  return d;
}

const isSet = (v: Amount | null | undefined): v is Amount =>
  v !== null && v !== undefined && v !== '';

export interface ShippingBracket {
  maxDesi: Amount;
  amount: Amount;
}

/** Pazaryeri gider profili (tenant ayarı; başlangıç değerleri `defaultCostProfile`). */
export interface CostProfile {
  commissionPct: Amount;
  paymentCommissionPct: Amount;
  transactionFee: Amount;
  shippingBrackets: readonly ShippingBracket[];
  lowAmountThreshold: Amount;
  lowAmountSurcharge: Amount;
  returnRatePct: Amount;
  /** null: iade kargo bedeli olarak desiye göre kargo baremi kullanılır. */
  returnShippingFee: Amount | null;
  penaltyRatePct: Amount;
  penaltyFee: Amount;
  packagingFee: Amount;
  storageFee: Amount;
  adShare: Amount;
}

/** Eski motorun `varsayilanProfil()` değerleri: yeni tenant profilinin başlangıcı. */
export function defaultCostProfile(): CostProfile {
  return {
    commissionPct: '15',
    paymentCommissionPct: '0',
    transactionFee: '5',
    shippingBrackets: [{ maxDesi: '30', amount: '110' }],
    lowAmountThreshold: '300',
    lowAmountSurcharge: '0',
    returnRatePct: '5',
    returnShippingFee: null,
    penaltyRatePct: '0',
    penaltyFee: '0',
    packagingFee: '3',
    storageFee: '0',
    adShare: '0',
  };
}

/** Listeleme bazlı özel değerler (null/undefined/'' = devral). */
export interface ListingOverrides {
  commissionPct?: Amount | null;
  paymentCommissionPct?: Amount | null;
  transactionFee?: Amount | null;
  shipping?: Amount | null;
  lowAmountSurcharge?: Amount | null;
  expectedReturn?: Amount | null;
  expectedPenalty?: Amount | null;
  packaging?: Amount | null;
  storage?: Amount | null;
  adShare?: Amount | null;
}

export interface ProfitInput {
  salePrice: Amount | null;
  /** KDV hariç birim alış maliyeti (`product_variants.purchase_cost`); yoksa 0. */
  purchaseCost: Amount | null;
  desi: Amount | null;
  profile: CostProfile;
  /** Bu pazaryeri + kategori için geçerli komisyon oranı; yoksa null. */
  categoryCommissionPct?: Amount | null;
  overrides?: ListingOverrides;
}

export type ProfitItemKey =
  | 'sale'
  | 'commission'
  | 'paymentCommission'
  | 'transactionFee'
  | 'shipping'
  | 'lowAmountSurcharge'
  | 'expectedReturn'
  | 'expectedPenalty'
  | 'packaging'
  | 'storage'
  | 'adShare'
  | 'productCost';

export type ProfitSource = 'input' | 'override' | 'category' | 'profile';

export interface ProfitItem {
  key: ProfitItemKey;
  /** 2 haneli tutar ("67.50"); `sign` gelir (+1) / gider (-1). */
  amount: string;
  sign: 1 | -1;
  source: ProfitSource;
  /** Yüzdeli kalemlerde uygulanan oran. */
  ratePct?: string;
}

export interface ProfitResult {
  items: ProfitItem[];
  netProfit: string;
  /** netProfit / satış × 100, 2 hane; satış 0 ise "0.00". */
  marginPct: string;
}

/** Artan `maxDesi` sırasında `desi ≤ maxDesi` olan ilk barem; aşılırsa son barem; barem yoksa 0. */
export function shippingForDesi(
  brackets: readonly ShippingBracket[],
  desi: Amount,
): Decimal {
  const d = toDecimal(desi, 'desi');
  const sorted = brackets
    .map((b, i) => ({
      max: toDecimal(b.maxDesi, `shippingBrackets[${i}].maxDesi`),
      amount: toDecimal(b.amount, `shippingBrackets[${i}].amount`),
    }))
    .sort((a, b) => a.max.comparedTo(b.max));
  for (const b of sorted) if (d.lte(b.max)) return b.amount;
  return sorted.length > 0
    ? sorted[sorted.length - 1].amount
    : new Prisma.Decimal(0);
}

interface Resolved {
  value: Decimal;
  source: ProfitSource;
}

export function calculateProfit(input: ProfitInput): ProfitResult {
  const p = input.profile;
  const o = input.overrides ?? {};
  const zero = new Prisma.Decimal(0);
  const opt = (v: Amount | null | undefined, field: string) =>
    isSet(v) ? toDecimal(v, field) : zero;
  const sale = opt(input.salePrice, 'salePrice');
  const cost = opt(input.purchaseCost, 'purchaseCost');
  const desi = opt(input.desi, 'desi');

  const resolve = (
    override: Amount | null | undefined,
    field: string,
    fallback: () => Resolved,
  ): Resolved =>
    isSet(override)
      ? { value: toDecimal(override, field), source: 'override' }
      : fallback();
  const fromProfile = (v: Amount, field: string) => (): Resolved => ({
    value: toDecimal(v, field),
    source: 'profile',
  });

  const commissionRate = resolve(o.commissionPct, 'commissionPct', () =>
    isSet(input.categoryCommissionPct)
      ? {
          value: toDecimal(
            input.categoryCommissionPct,
            'categoryCommissionPct',
          ),
          source: 'category',
        }
      : fromProfile(p.commissionPct, 'commissionPct')(),
  );
  const paymentRate = resolve(
    o.paymentCommissionPct,
    'paymentCommissionPct',
    fromProfile(p.paymentCommissionPct, 'paymentCommissionPct'),
  );
  const defaultShipping = shippingForDesi(p.shippingBrackets, desi);
  const threshold = toDecimal(p.lowAmountThreshold, 'lowAmountThreshold');
  const surcharge = toDecimal(p.lowAmountSurcharge, 'lowAmountSurcharge');
  // Eski motor gibi: iade kargosu, listelemedeki özel kargo bedelinden değil baremden alınır.
  const returnShipping = isSet(p.returnShippingFee)
    ? toDecimal(p.returnShippingFee, 'returnShippingFee')
    : defaultShipping;

  const costs: [ProfitItemKey, Resolved, Decimal?][] = [
    [
      'commission',
      {
        value: sale.mul(commissionRate.value).div(100),
        source: commissionRate.source,
      },
      commissionRate.value,
    ],
    [
      'paymentCommission',
      {
        value: sale.mul(paymentRate.value).div(100),
        source: paymentRate.source,
      },
      paymentRate.value,
    ],
    [
      'transactionFee',
      resolve(
        o.transactionFee,
        'transactionFee',
        fromProfile(p.transactionFee, 'transactionFee'),
      ),
    ],
    [
      'shipping',
      resolve(o.shipping, 'shipping', () => ({
        value: defaultShipping,
        source: 'profile',
      })),
    ],
    [
      'lowAmountSurcharge',
      resolve(o.lowAmountSurcharge, 'lowAmountSurcharge', () => ({
        value:
          surcharge.gt(0) && sale.gt(0) && sale.lt(threshold)
            ? surcharge
            : zero,
        source: 'profile',
      })),
    ],
    [
      'expectedReturn',
      resolve(o.expectedReturn, 'expectedReturn', () => ({
        value: toDecimal(p.returnRatePct, 'returnRatePct')
          .div(100)
          .mul(returnShipping),
        source: 'profile',
      })),
    ],
    [
      'expectedPenalty',
      resolve(o.expectedPenalty, 'expectedPenalty', () => ({
        value: toDecimal(p.penaltyRatePct, 'penaltyRatePct')
          .div(100)
          .mul(toDecimal(p.penaltyFee, 'penaltyFee')),
        source: 'profile',
      })),
    ],
    [
      'packaging',
      resolve(
        o.packaging,
        'packaging',
        fromProfile(p.packagingFee, 'packagingFee'),
      ),
    ],
    [
      'storage',
      resolve(o.storage, 'storage', fromProfile(p.storageFee, 'storageFee')),
    ],
    [
      'adShare',
      resolve(o.adShare, 'adShare', fromProfile(p.adShare, 'adShare')),
    ],
    ['productCost', { value: cost, source: 'input' }],
  ];

  const r2 = (d: Decimal) => d.toDecimalPlaces(2, ROUND);
  const saleRounded = r2(sale);
  const items: ProfitItem[] = [
    { key: 'sale', amount: saleRounded.toFixed(2), sign: 1, source: 'input' },
    ...costs.map(([key, { value, source }, rate]): ProfitItem => ({
      key,
      amount: r2(value).toFixed(2),
      sign: -1,
      source,
      ...(rate ? { ratePct: rate.toString() } : {}),
    })),
  ];
  const net = items.reduce(
    (t, i) => t.add(new Prisma.Decimal(i.amount).mul(i.sign)),
    zero,
  );
  const margin = saleRounded.isZero() ? zero : net.div(saleRounded).mul(100);
  return {
    items,
    netProfit: net.toFixed(2),
    marginPct: r2(margin).toFixed(2),
  };
}
