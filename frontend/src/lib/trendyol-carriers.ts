/**
 * Trendyol changeCargoProvider carrier codes and display names.
 * Mirrors backend/src/channels/trendyol-carriers.ts.
 */
export const TRENDYOL_CARRIER_CODES = [
  'YKMP',
  'ARASMP',
  'SURATMP',
  'HOROZMP',
  'DHLECOMMP',
  'PTTMP',
  'CEVAMP',
  'TEXMP',
  'KOLAYGELSINMP',
] as const;

export type TrendyolCarrierCode = (typeof TRENDYOL_CARRIER_CODES)[number];

export const TRENDYOL_CARRIERS: readonly {
  code: TrendyolCarrierCode;
  label: string;
}[] = [
  { code: 'YKMP', label: 'Yurtiçi Kargo' },
  { code: 'ARASMP', label: 'Aras Kargo' },
  { code: 'SURATMP', label: 'Sürat Kargo' },
  { code: 'HOROZMP', label: 'Horoz Lojistik' },
  { code: 'DHLECOMMP', label: 'DHL eCommerce' },
  { code: 'PTTMP', label: 'PTT Kargo' },
  { code: 'CEVAMP', label: 'CEVA' },
  { code: 'TEXMP', label: 'Trendyol Express' },
  { code: 'KOLAYGELSINMP', label: 'Kolay Gelsin' },
];

export const TRENDYOL_CARRIER_LABEL: Readonly<Record<TrendyolCarrierCode, string>> =
  Object.fromEntries(TRENDYOL_CARRIERS.map((c) => [c.code, c.label])) as Record<
    TrendyolCarrierCode,
    string
  >;

export function isTrendyolCarrierCode(value: unknown): value is TrendyolCarrierCode {
  return (
    typeof value === 'string' &&
    (TRENDYOL_CARRIER_CODES as readonly string[]).includes(value)
  );
}

export function trendyolCarrierLabel(code: string): string {
  return isTrendyolCarrierCode(code) ? TRENDYOL_CARRIER_LABEL[code] : code;
}

const TURKISH_ASCII: Readonly<Record<string, string>> = {
  ç: 'c',
  ğ: 'g',
  ı: 'i',
  ö: 'o',
  ş: 's',
  ü: 'u',
};

const CARRIER_ALIASES: Readonly<Record<string, TrendyolCarrierCode>> = {
  ykmp: 'YKMP',
  yurtici: 'YKMP',
  'yurtici kargo': 'YKMP',
  arasmp: 'ARASMP',
  aras: 'ARASMP',
  'aras kargo': 'ARASMP',
  suratmp: 'SURATMP',
  surat: 'SURATMP',
  'surat kargo': 'SURATMP',
  horozmp: 'HOROZMP',
  horoz: 'HOROZMP',
  'horoz lojistik': 'HOROZMP',
  'horoz kargo': 'HOROZMP',
  dhlecommp: 'DHLECOMMP',
  dhl: 'DHLECOMMP',
  'dhl ecommerce': 'DHLECOMMP',
  'dhl e commerce': 'DHLECOMMP',
  'dhl kargo': 'DHLECOMMP',
  pttmp: 'PTTMP',
  ptt: 'PTTMP',
  'ptt kargo': 'PTTMP',
  cevamp: 'CEVAMP',
  ceva: 'CEVAMP',
  'ceva lojistik': 'CEVAMP',
  'ceva kargo': 'CEVAMP',
  texmp: 'TEXMP',
  tex: 'TEXMP',
  'trendyol express': 'TEXMP',
  'trendyol ekspres': 'TEXMP',
  kolaygelsinmp: 'KOLAYGELSINMP',
  'kolay gelsin': 'KOLAYGELSINMP',
  kolaygelsin: 'KOLAYGELSINMP',
  'kolay gelsin kargo': 'KOLAYGELSINMP',
};

export function trendyolCarrierCode(
  name: string | null | undefined,
): TrendyolCarrierCode | null {
  if (typeof name !== 'string') return null;
  const key = name
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '')
    .replace(/[çğıöşü]/g, (ch) => TURKISH_ASCII[ch] ?? ch)
    .replace(/[-()/.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\s+(?:marketplace|mp))+$/g, '')
    .trim();
  if (!key) return null;
  return Object.hasOwn(CARRIER_ALIASES, key) ? CARRIER_ALIASES[key] : null;
}
