/**
 * Entegrasyon durumu, yedekleme/sistem sağlığı, mutabakat ve rakip takibi için servis katmanı.
 * Şimdilik sahte veri; gerçek uçlar sonraki aşamada bağlanır:
 * GET /api/v1/system/health, GET /api/v1/system/backups, POST /api/v1/system/backups,
 * GET /api/v1/finance/reconciliation, GET/POST /api/v1/competitors.
 */
import type { MarketplaceCode } from '@/lib/marketplaces';

export interface IntegrationStatus {
  code: MarketplaceCode;
  state: 'connected' | 'not-connected';
  lastSync: string | null;
}

export const INTEGRATIONS: IntegrationStatus[] = [
  { code: 'trendyol', state: 'connected', lastSync: '14:20' },
  { code: 'hepsiburada', state: 'connected', lastSync: '14:18' },
  { code: 'amazon', state: 'not-connected', lastSync: null },
  { code: 'n11', state: 'not-connected', lastSync: null },
  { code: 'ozon', state: 'not-connected', lastSync: null },
  { code: 'temu', state: 'connected', lastSync: '13:55' },
  { code: 'shopier', state: 'not-connected', lastSync: null },
  { code: 'pazarama', state: 'not-connected', lastSync: null },
  { code: 'pttavm', state: 'not-connected', lastSync: null },
  { code: 'teknosa', state: 'not-connected', lastSync: null },
  { code: 'mediamarkt', state: 'not-connected', lastSync: null },
  { code: 'koctas', state: 'not-connected', lastSync: null },
  { code: 'pasaj', state: 'not-connected', lastSync: null },
];

export interface BackupRow {
  id: string;
  at: string;
  kind: 'Otomatik' | 'Manuel';
  sizeMb: number;
  status: 'Başarılı' | 'Hata';
  location: string;
}

export const BACKUPS: BackupRow[] = [
  {
    id: 'b1',
    at: '20.12.2026 03:00',
    kind: 'Otomatik',
    sizeMb: 412,
    status: 'Başarılı',
    location: 'Şifreli depo',
  },
  {
    id: 'b2',
    at: '19.12.2026 03:00',
    kind: 'Otomatik',
    sizeMb: 409,
    status: 'Başarılı',
    location: 'Şifreli depo',
  },
  {
    id: 'b3',
    at: '18.12.2026 15:42',
    kind: 'Manuel',
    sizeMb: 405,
    status: 'Başarılı',
    location: 'Şifreli depo',
  },
  {
    id: 'b4',
    at: '18.12.2026 03:00',
    kind: 'Otomatik',
    sizeMb: 404,
    status: 'Başarılı',
    location: 'Şifreli depo',
  },
  {
    id: 'b5',
    at: '17.12.2026 03:00',
    kind: 'Otomatik',
    sizeMb: 401,
    status: 'Başarılı',
    location: 'Şifreli depo',
  },
];

export const HEALTH = [
  {
    name: 'PostgreSQL',
    detail: 'Bağlantı havuzu 12/50 · gecikme 3 ms',
    ok: true,
  },
  { name: 'Redis', detail: 'Bellek 38 MB · kuyruk 0 bekleyen', ok: true },
  {
    name: 'Otomatik Yedekleme',
    detail: 'Son yedek bugün 03:00 · sonraki yarın 03:00',
    ok: true,
  },
];

export interface ReconRow {
  channel: MarketplaceCode;
  due: string;
  expected: number;
  statement: number;
}

export const RECON: ReconRow[] = [
  {
    channel: 'trendyol',
    due: '23.12.2026',
    expected: 48210.5,
    statement: 48210.5,
  },
  {
    channel: 'hepsiburada',
    due: '24.12.2026',
    expected: 21480,
    statement: 21310.75,
  },
  { channel: 'temu', due: '27.12.2026', expected: 9120.4, statement: 9120.4 },
];

export function reconStatus(r: ReconRow): {
  diff: number;
  label: 'Eşleşti' | 'Fark var';
} {
  const diff = Math.round((r.statement - r.expected) * 100) / 100;
  return { diff, label: diff === 0 ? 'Eşleşti' : 'Fark var' };
}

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
