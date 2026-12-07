import { Prisma } from '../../generated/prisma/client.js';

/**
 * e-Fatura motoru: tutar hesabı (docs/E_INVOICE_ENGINE.md §3, §5).
 * FaturaKes `lib/invoice.js` (SHA-256 f207a6ab9d2e) saf fonksiyonlarının TypeScript uyarlaması.
 * Farklar: tutarlar JS Number değil Prisma.Decimal; çıktı 2 haneli ondalık dize ("1082.50").
 * Yuvarlama ROUND_HALF_UP, satır bazında; toplam yuvarlanmış satırlardan alınır.
 * I/O yok; tenant/sipariş verisi çağıran servisten gelir.
 */
type Decimal = Prisma.Decimal;
const D = (v: string | number | Decimal): Decimal => new Prisma.Decimal(v);
const ROUND = Prisma.Decimal.ROUND_HALF_UP;
const ZERO = D(0);

export type Amount = string | number | Decimal;

/** Sayı olmayan değer için 0 (FaturaKes `Number(x) || 0` davranışı). */
/** Sonlu olmayan (NaN/Infinity) ve sınır dışı değerler 0 sayılır. */
const LIMIT = D('1e12');
function toDecimal(value: unknown): Decimal {
  let d: Decimal;
  if (value instanceof Prisma.Decimal) d = value;
  else if (typeof value === 'number') d = Number.isFinite(value) ? D(value) : ZERO;
  else if (typeof value === 'string' && value.trim() !== '') {
    try {
      d = D(value.trim());
    } catch {
      return ZERO;
    }
  } else return ZERO;
  return d.isFinite() && d.abs().lt(LIMIT) ? d : ZERO;
}

export const round2 = (v: unknown): Decimal => toDecimal(v).toDecimalPlaces(2, ROUND);
export const round4 = (v: unknown): Decimal => toDecimal(v).toDecimalPlaces(4, ROUND);
/** Metin alanı: dize/sayı dışındaki değer boş sayılır. */
export const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
const max0 = (v: Decimal): Decimal => (v.isNegative() ? ZERO : v);

/**
 * KDV oranı yüzde olarak 0–100. 0 < x < 1 kesir kabul edilip yüzdeye çevrilir (0.2 → 20).
 * FaturaKes'ten fark: 1 kesir sayılmaz (%1 KDV geçerli bir orandır). Boş/null/geçersiz oran
 * `fallback`'e (firma varsayılan oranı) düşer; FaturaKes boş/null'u %0 sayıyordu (§5).
 */
export function normalizeVatRate(value: unknown, fallback: unknown = 20): Decimal {
  const parse = (v: unknown): Decimal | null => {
    if (v instanceof Prisma.Decimal) return v.isFinite() ? v : null;
    if (typeof v === 'number') return Number.isFinite(v) ? D(v) : null;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return D(v.trim());
    return null;
  };
  let rate = parse(value) ?? parse(fallback) ?? D(20);
  if (rate.gt(0) && rate.lt(1)) rate = rate.mul(100);
  return Prisma.Decimal.min(100, Prisma.Decimal.max(0, rate.toDecimalPlaces(2, ROUND)));
}

export type InvoiceProfile = 'EARSIVFATURA' | 'TICARIFATURA';

export function normalizeProfile(value: unknown, fallback: InvoiceProfile = 'EARSIVFATURA'): InvoiceProfile {
  const p = text(value).trim().toUpperCase();
  if (p === 'TICARIFATURA' || p === 'EARSIVFATURA') return p;
  return fallback === 'TICARIFATURA' ? 'TICARIFATURA' : 'EARSIVFATURA';
}

export interface RawLine {
  name?: string;
  sku?: string;
  quantity: unknown;
  /** KDV dahil birim fiyat (pazaryeri fiyatı). */
  unitPriceGross: unknown;
  vatRate?: unknown;
}

export interface InvoiceLine {
  name: string;
  sku: string;
  quantity: string;
  unitPriceGross: string;
  vatRate: string;
  discountGross: string;
  unitPriceNet: string;
  lineNet: string;
  lineVat: string;
  lineGross: string;
}

export interface InvoiceTotals {
  net: string;
  vat: string;
  gross: string;
  discount: string;
}

export interface ComputeInput {
  lines?: RawLine[];
  shippingGross?: unknown;
  discountGross?: unknown;
  defaultVatRate?: unknown;
  allowEmpty?: boolean;
}

export interface ComputeResult {
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  error: string | null;
}

const fix2 = (v: Decimal): string => v.toFixed(2, ROUND);
const fix4 = (v: Decimal): string => v.toFixed(4, ROUND);

function splitGross(gross: Decimal, rate: Decimal): { net: Decimal; vat: Decimal } {
  const net = rate.gt(0) ? gross.div(rate.div(100).plus(1)).toDecimalPlaces(2, ROUND) : gross;
  return { net, vat: gross.minus(net) };
}

/**
 * KDV dahil sipariş satırlarını KDV hariç fatura satırlarına çevirir.
 * Net tutar KDV dahil satır tutarından geri hesaplanır (kuruş farkı olmaz: net + kdv = brüt).
 * İndirim satırlara brüt oranında dağıtılır; kalan kuruş son satıra yazılır.
 */
export function computeInvoiceLines(input: ComputeInput): ComputeResult {
  const { lines = [], shippingGross = 0, discountGross = 0, defaultVatRate = 20, allowEmpty = false } = input;

  const products = lines
    .map((l) => ({
      name: String(l.name ?? 'Ürün').trim() || 'Ürün',
      sku: String(l.sku ?? '').trim(),
      quantity: max0(toDecimal(l.quantity)),
      unitPriceGross: max0(round2(l.unitPriceGross)),
      vatRate: normalizeVatRate(l.vatRate, defaultVatRate),
      gross: ZERO,
      discountGross: ZERO,
    }))
    .filter((l) => l.quantity.gt(0));

  if (!products.length) {
    return {
      lines: [],
      totals: { net: '0.00', vat: '0.00', gross: '0.00', discount: '0.00' },
      error: allowEmpty ? null : 'Faturaya eklenecek ürün satırı yok.',
    };
  }

  for (const l of products) l.gross = l.unitPriceGross.mul(l.quantity).toDecimalPlaces(2, ROUND);

  const productTotal = products.reduce((s, l) => s.plus(l.gross), ZERO);
  const discount = Prisma.Decimal.min(max0(round2(discountGross)), productTotal);

  if (discount.gt(0) && productTotal.gt(0)) {
    // Oransal pay aşağı yuvarlanır (toplam indirimi aşamaz); kalan kuruşlar sondan başa,
    // satır brütünü aşmadan dağıtılır. Böylece hiçbir pay negatif olmaz ve paylar toplamı = indirim.
    const shares = products.map((l) =>
      Prisma.Decimal.min(discount.mul(l.gross).div(productTotal).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN), l.gross),
    );
    let rest = discount.minus(shares.reduce((s, v) => s.plus(v), ZERO));
    for (let i = products.length - 1; i >= 0 && rest.gt(0); i--) {
      const add = Prisma.Decimal.min(rest, products[i].gross.minus(shares[i]));
      shares[i] = shares[i].plus(add);
      rest = rest.minus(add);
    }
    products.forEach((l, i) => {
      l.discountGross = shares[i];
      l.gross = l.gross.minus(shares[i]);
    });
  }

  const computed: InvoiceLine[] = products.map((l) => {
    const { net, vat } = splitGross(l.gross, l.vatRate);
    return {
      name: l.name,
      sku: l.sku,
      quantity: l.quantity.toString(),
      unitPriceGross: fix2(l.unitPriceGross),
      vatRate: l.vatRate.toString(),
      discountGross: fix2(l.discountGross),
      unitPriceNet: fix4(net.div(l.quantity)),
      lineNet: fix2(net),
      lineVat: fix2(vat),
      lineGross: fix2(l.gross),
    };
  });

  const shipping = round2(shippingGross);
  if (shipping.gt(0)) {
    const rate = normalizeVatRate(defaultVatRate, 20);
    const { net, vat } = splitGross(shipping, rate);
    computed.push({
      name: 'Kargo',
      sku: '',
      quantity: '1',
      unitPriceGross: fix2(shipping),
      vatRate: rate.toString(),
      discountGross: '0.00',
      unitPriceNet: fix4(net),
      lineNet: fix2(net),
      lineVat: fix2(vat),
      lineGross: fix2(shipping),
    });
  }

  const sum = (k: 'lineNet' | 'lineVat' | 'lineGross') => fix2(computed.reduce((s, l) => s.plus(l[k]), ZERO));
  return {
    lines: computed,
    totals: { net: sum('lineNet'), vat: sum('lineVat'), gross: sum('lineGross'), discount: fix2(discount) },
    error: null,
  };
}

export interface Party {
  name?: string;
  taxId?: string;
  taxOffice?: string;
  address?: string;
  district?: string;
  city?: string;
  email?: string;
  phone?: string;
}

export interface ValidationInput {
  customer?: Party & { taxIdAssumed?: boolean };
  lines?: unknown[];
  totals?: { gross?: unknown };
}

export interface ValidationResult {
  errors: string[];
  warnings: string[];
  canXml: boolean;
}

const digits = (v: unknown): string => text(v).replace(/\D/g, '');
const blank = (v: unknown): boolean => !text(v).trim();

/** Fatura kesilmeden önce satıcı (firma) ve alıcı bilgisinin zorunlu alanlarını denetler. */
export function validateInvoice(invoice: ValidationInput, company: Party): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const customer = invoice.customer ?? {};

  if (blank(company.name)) errors.push('Firma unvanı eksik.');
  const companyTaxId = digits(company.taxId);
  if (companyTaxId.length !== 10 && companyTaxId.length !== 11) errors.push('Firma VKN/TCKN 10 veya 11 haneli olmalı.');
  if (blank(company.city)) errors.push('Firma ili eksik.');
  if (blank(company.address)) errors.push('Firma adresi eksik.');
  if (companyTaxId.length === 10 && blank(company.taxOffice)) warnings.push('Firma vergi dairesi eksik.');

  if (blank(customer.name)) errors.push('Alıcı adı/unvanı eksik.');
  const customerTaxId = digits(customer.taxId);
  if (customerTaxId.length !== 10 && customerTaxId.length !== 11) errors.push('Alıcı VKN/TCKN 10 veya 11 haneli olmalı.');
  if (blank(customer.city)) errors.push('Alıcı ili eksik.');
  if (blank(customer.address)) errors.push('Alıcı adresi eksik.');
  if (customerTaxId.length === 10 && blank(customer.taxOffice)) {
    warnings.push('Alıcı vergi dairesi eksik (kurumsal alıcı).');
  }
  if (customer.taxIdAssumed) warnings.push('Alıcı TCKN bulunmadığı için 11111111111 kullanıldı.');
  if (!invoice.lines?.length) errors.push('Fatura satırı yok.');
  if (!toDecimal(invoice.totals?.gross).gt(0)) errors.push('Fatura toplamı sıfır.');

  return { errors, warnings, canXml: errors.length === 0 };
}

/** Kullanıcı seçimi önceliklidir; yoksa 10 haneli VKN e-Fatura adayı, TCKN/boş e-Arşiv. */
export function invoiceKind(invoice: { eFatura?: boolean; customer?: Party }): 'efatura' | 'earsiv' {
  if (invoice.eFatura === true) return 'efatura';
  if (invoice.eFatura === false) return 'earsiv';
  return digits(invoice.customer?.taxId).length === 10 ? 'efatura' : 'earsiv';
}

/** Fatura notu şablonu: {marketplace}, {orderNo}. */
export function invoiceNote(template: string | undefined, marketplace: string, orderNo: string): string {
  return (template || '{marketplace} Sipariş No: {orderNo}')
    .replace(/\{marketplace\}/g, marketplace)
    .replace(/\{orderNo\}/g, orderNo)
    .trim();
}
