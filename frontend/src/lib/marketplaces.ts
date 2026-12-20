/** Kurumsal pazaryeri renkleri ve kısaltmaları (tasarım sistemi, bölüm 2). */
export type MarketplaceCode =
  | 'trendyol'
  | 'hepsiburada'
  | 'amazon'
  | 'n11'
  | 'ozon'
  | 'temu'
  | 'shopier'
  | 'pazarama'
  | 'pttavm'
  | 'teknosa'
  | 'mediamarkt'
  | 'koctas'
  | 'pasaj';

export interface MarketplaceInfo {
  code: MarketplaceCode;
  name: string;
  /** Zemin rengi. */
  bg: string;
  /** Kısaltma rengi. */
  fg: string;
  /** Büyük harf kısaltma. */
  abbr: string;
}

export const MARKETPLACES: Record<MarketplaceCode, MarketplaceInfo> = {
  trendyol: {
    code: 'trendyol',
    name: 'Trendyol',
    bg: '#F27A1A',
    fg: '#FFFFFF',
    abbr: 'TY',
  },
  hepsiburada: {
    code: 'hepsiburada',
    name: 'Hepsiburada',
    bg: '#FF6000',
    fg: '#FFFFFF',
    abbr: 'HB',
  },
  amazon: {
    code: 'amazon',
    name: 'Amazon TR',
    bg: '#232F3E',
    fg: '#FFFFFF',
    abbr: 'A',
  },
  n11: { code: 'n11', name: 'N11', bg: '#5D3EBC', fg: '#FFFFFF', abbr: 'N11' },
  ozon: {
    code: 'ozon',
    name: 'Ozon',
    bg: '#005BFF',
    fg: '#FFFFFF',
    abbr: 'OZ',
  },
  temu: {
    code: 'temu',
    name: 'Temu',
    bg: '#FB7701',
    fg: '#FFFFFF',
    abbr: 'TEMU',
  },
  shopier: {
    code: 'shopier',
    name: 'Shopier',
    bg: '#1D4ED8',
    fg: '#FFFFFF',
    abbr: 'S',
  },
  pazarama: {
    code: 'pazarama',
    name: 'Pazarama',
    bg: '#E60050',
    fg: '#FFFFFF',
    abbr: 'P',
  },
  pttavm: {
    code: 'pttavm',
    name: 'PttAVM',
    bg: '#F7C600',
    fg: '#1C3D8C',
    abbr: 'PTT',
  },
  teknosa: {
    code: 'teknosa',
    name: 'Teknosa',
    bg: '#F26522',
    fg: '#FFFFFF',
    abbr: 'T',
  },
  mediamarkt: {
    code: 'mediamarkt',
    name: 'MediaMarkt',
    bg: '#DF0000',
    fg: '#FFFFFF',
    abbr: 'MM',
  },
  koctas: {
    code: 'koctas',
    name: 'Koçtaş',
    bg: '#EA580C',
    fg: '#FFFFFF',
    abbr: 'KÇ',
  },
  pasaj: {
    code: 'pasaj',
    name: 'Turkcell Pasaj',
    bg: '#FFC900',
    fg: '#2855AC',
    abbr: 'TP',
  },
};

export const MARKETPLACE_ORDER = Object.keys(MARKETPLACES) as MarketplaceCode[];

/** Backend kanal kodunu (büyük/küçük harf, boşluk) bilinen koda çevirir; bilinmiyorsa null. */
export function marketplaceFor(
  channel: string | null | undefined,
): MarketplaceInfo | null {
  const key = (channel ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const alias: Record<string, MarketplaceCode> = {
    amazontr: 'amazon',
    ptt: 'pttavm',
    turkcellpasaj: 'pasaj',
    koctas: 'koctas',
  };
  const code = (alias[key] ?? key) as MarketplaceCode;
  return MARKETPLACES[code] ?? null;
}
