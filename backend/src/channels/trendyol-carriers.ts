/**
 * Trendyol changeCargoProvider cargo provider codes and display names.
 *
 * Confirmed in Trendyol documentation:
 *   - YKMP: "Yurtiçi Kargo"
 *   - SURATMP: "Sürat Kargo"
 *   - KOLAYGELSINMP: "Kolay Gelsin"
 *
 * Inferred from the code names (not explicitly spelled out in the docs table):
 *   - ARASMP: "Aras Kargo"
 *   - HOROZMP: "Horoz Lojistik"
 *   - DHLECOMMP: "DHL eCommerce"
 *   - PTTMP: "PTT Kargo"
 *   - CEVAMP: "CEVA"
 *   - TEXMP: "Trendyol Express"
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

export const TRENDYOL_CARRIER_LABEL: Readonly<
  Record<TrendyolCarrierCode, string>
> = Object.fromEntries(
  TRENDYOL_CARRIERS.map((c) => [c.code, c.label]),
) as Record<TrendyolCarrierCode, string>;

export function isTrendyolCarrierCode(
  value: unknown,
): value is TrendyolCarrierCode {
  return (
    typeof value === 'string' &&
    (TRENDYOL_CARRIER_CODES as readonly string[]).includes(value)
  );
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

function normalizeCarrierName(raw: string): string {
  return raw
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '')
    .replace(/[çğıöşü]/g, (ch) => TURKISH_ASCII[ch] ?? ch)
    .replace(/[-()/.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\s+(?:marketplace|mp))+$/g, '')
    .trim();
}

/**
 * Resolves a carrier name (rule text such as "Yurtiçi Kargo", "Yurtiçi", "Horoz",
 * or an order's cargoProvider such as "Aras Kargo Marketplace") to a Trendyol
 * cargo provider code, Turkish case-insensitively. Returns null when unknown.
 */
export function carrierCode(
  name: string | null | undefined,
): TrendyolCarrierCode | null {
  if (typeof name !== 'string') return null;
  const key = normalizeCarrierName(name);
  if (!key) return null;
  return Object.hasOwn(CARRIER_ALIASES, key) ? CARRIER_ALIASES[key] : null;
}
