/**
 * AI Rakip Satış Takibi için servis katmanı. Şimdilik sahte veri; gerçek uç
 * (GET/POST /api/v1/competitors) sonraki aşamada bağlanır.
 * Entegrasyon, mutabakat ve sistem sağlığı gerçek uçlara bağlandı (services/finance.ts).
 */

export interface CompetitorRow {
  id: string;
  name: string;
  store: string;
  daily: number;
  weekly: number;
  monthly: number;
  priceChange: number;
  stockMove: number;
}

export const COMPETITORS: CompetitorRow[] = [
  {
    id: 'c1',
    name: 'Silikon Kılıf Seti',
    store: 'MobilPazar',
    daily: 48,
    weekly: 288,
    monthly: 1210,
    priceChange: -4.5,
    stockMove: -38,
  },
  {
    id: 'c2',
    name: 'Hızlı Şarj Kablosu',
    store: 'KablocuTR',
    daily: 17,
    weekly: 120,
    monthly: 505,
    priceChange: 0,
    stockMove: -12,
  },
  {
    id: 'c3',
    name: 'Kulaklık Pro',
    store: 'SesDünyası',
    daily: 9,
    weekly: 66,
    monthly: 270,
    priceChange: 6.2,
    stockMove: 140,
  },
];

export function trend(c: CompetitorRow): 'up' | 'down' | 'flat' {
  const perDayFromWeek = c.weekly / 7;
  if (c.daily > perDayFromWeek * 1.05) return 'up';
  if (c.daily < perDayFromWeek * 0.95) return 'down';
  return 'flat';
}
