/** Komuta Merkezi anasayfasının saf mantığı: başlık, çubuklar ve iş listesi. */
import { exceptionBadge, timeLeft } from './order-exceptions';

/** Süre kovaları kümülatiftir: under8h, under4h ve overdue'yu da içerir. */
export interface Radar {
  under1h: number;
  under4h: number;
  under8h: number;
  overdue: number;
  noDeadline: number;
}

export interface ExceptionRow {
  id: string;
  channel: string;
  externalOrderNo: string | null;
  slaDeadline: string | null;
  exceptionType: string;
  exceptionNote: string | null;
}

export function headline(radar: Radar | undefined): string {
  if (!radar) return 'Komuta Merkezi';
  if (radar.overdue > 0) return `${radar.overdue} siparişin kargo süresi geçti`;
  if (radar.under4h > 0) return `${radar.under4h} sipariş 4 saat içinde kargoya verilmeli`;
  if (radar.under8h > 0) return `${radar.under8h} sipariş 8 saat içinde kargoya verilmeli`;
  return 'Önümüzdeki 8 saatte süresi dolan sipariş yok';
}

export interface SlaBar {
  label: string;
  count: number;
  /** En kalabalık kovaya göre genişlik (0–100). */
  percent: number;
  color: string;
}

export function slaBars(radar: Radar): SlaBar[] {
  const rows = [
    { label: 'Geciken', count: radar.overdue, color: '#b91c1c' },
    { label: '4 saat içinde', count: radar.under4h - radar.overdue, color: '#ea580c' },
    { label: '8 saat içinde', count: radar.under8h - radar.under4h, color: '#fdba74' },
    { label: 'Süresi belirsiz', count: radar.noDeadline, color: '#94a3b8' },
  ];
  const max = Math.max(...rows.map((r) => r.count));
  return rows.map((r) => ({ ...r, percent: max > 0 ? Math.round((r.count / max) * 100) : 0 }));
}

export interface SalesDay {
  key: string;
  currency: string;
  revenue: string;
}

export interface WeekBar {
  day: string;
  label: string;
  amount: string;
  percent: number;
}

const WEEKDAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

/** `today`'den geriye `days` gün; "YYYY-MM-DD" (yerel saat farkı girmez). */
export function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** Bugünle biten 7 gün; satış olmayan gün sıfırdır. Number yalnız çubuk yüksekliği içindir. */
export function weekBars(today: string, rows: SalesDay[], currency: string): WeekBar[] {
  const amounts = new Map(rows.filter((r) => r.currency === currency).map((r) => [r.key, r.revenue]));
  const days = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const day = dayBefore(today, back);
    return {
      day,
      label: back === 0 ? 'Bugün' : WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()],
      amount: amounts.get(day) ?? '0',
    };
  });
  const max = Math.max(...days.map((d) => Number(d.amount)));
  return days.map((d) => ({
    ...d,
    percent: max > 0 ? Math.max(0, Math.round((Number(d.amount) / max) * 100)) : 0,
  }));
}

export type TaskKind = 'kargo' | 'paket' | 'siparis' | 'fatura' | 'soru' | 'diger';
export type TaskTone = 'red' | 'amber' | 'neutral';

export interface Task {
  key: string;
  kind: TaskKind;
  title: string;
  sub: string;
  when: string;
  tone: TaskTone;
  action: string;
  href: string;
  channel?: string;
  /** Kural uyarısı kaldırılabilen sipariş. */
  clearId?: string;
}

export interface TaskInput {
  now: number;
  exceptions: ExceptionRow[];
  /** null = üye göremiyor veya sayı bilinmiyor; satır çıkmaz. */
  pendingShipment?: number | null;
  packing: number | null;
  newOrders: number | null;
  invoices: number | null;
  questions: number | null;
  lowStock: number | null;
  outOfStock?: number | null;
  buyboxLost: number | null;
  integrationErrors: number | null;
}

/** Paketleme kuyruğu en çok bu kadar sipariş döner. */
export const PACKING_LIMIT = 100;
export const packingText = (count: number) =>
  count >= PACKING_LIMIT ? `${PACKING_LIMIT}+` : String(count);

const HOUR = 3_600_000;

function exceptionTask(e: ExceptionRow, now: number): Task {
  const badge = exceptionBadge(e.exceptionType).text;
  const left = e.slaDeadline ? Date.parse(e.slaDeadline) - now : null;
  const time = timeLeft(e.slaDeadline, now);
  return {
    key: `order-${e.id}`,
    kind: e.exceptionType === 'SLA_CRITICAL' ? 'kargo' : 'diger',
    title: e.externalOrderNo ?? `Sipariş #${e.id.slice(0, 8)}`,
    // The kind stays visible even when `when` shows the time left.
    sub: e.exceptionNote && e.exceptionNote !== badge ? `${badge} · ${e.exceptionNote}` : badge,
    when: left === null ? badge : left < 0 ? time : `${time} kaldı`,
    tone: left === null || left < 4 * HOUR || e.exceptionType === 'LOSS_ORDER' ? 'red' : 'amber',
    action: 'Siparişi aç',
    href: `/orders/${e.id}`,
    channel: e.channel,
    ...(e.exceptionType === 'RULE_FLAG' ? { clearId: e.id } : {}),
  };
}

export function buildTasks(i: TaskInput): Task[] {
  const row = (count: number | null | undefined, task: Omit<Task, 'key'>): Task[] =>
    count ? [{ key: task.title, ...task }] : [];
  return [
    ...i.exceptions.map((e) => exceptionTask(e, i.now)),
    ...row(i.pendingShipment, {
      kind: 'kargo',
      title: `${i.pendingShipment} sipariş kargoya verilecek`,
      sub: 'Henüz kargoya verilmeyen bütün siparişler',
      when: 'Kargo bekliyor',
      tone: 'amber',
      action: 'Siparişleri aç',
      href: '/orders',
    }),
    ...row(i.packing, {
      kind: 'paket',
      title: `${packingText(i.packing ?? 0)} sipariş paketlenecek`,
      sub: 'Paketleme kuyruğunda',
      when: 'Paket bekliyor',
      tone: 'amber',
      action: 'Paketle',
      href: '/packing',
    }),
    ...row(i.newOrders, {
      kind: 'siparis',
      title: `${i.newOrders} yeni sipariş var`,
      sub: 'Henüz işleme alınmadı',
      when: 'Yeni',
      tone: 'neutral',
      action: 'Siparişleri aç',
      href: '/orders',
    }),
    ...row(i.invoices, {
      kind: 'fatura',
      title: `${i.invoices} siparişin faturası yok`,
      sub: 'İptal edilenler hariç',
      when: 'Fatura bekliyor',
      tone: 'amber',
      action: 'Toplu fatura kes',
      href: '/orders?bulk=invoice',
    }),
    ...row(i.questions, {
      kind: 'soru',
      title: `${i.questions} müşteri sorusu yanıt bekliyor`,
      sub: 'Pazaryerinden gelen sorular',
      when: 'Yanıt bekliyor',
      tone: 'amber',
      action: 'Soruları aç',
      href: '/qa-reviews',
    }),
    ...row(i.outOfStock, {
      kind: 'diger',
      title: `${i.outOfStock} varyantta stok yok`,
      sub: 'Stok sıfır veya altında',
      when: 'Stok yok',
      tone: 'red',
      action: 'Stoka git',
      href: '/stock',
    }),
    ...row(i.lowStock, {
      kind: 'diger',
      title: `${i.lowStock} ürün stok eşiğinin altında`,
      sub: 'Yenileme önerisine bak',
      when: 'Stok',
      tone: 'neutral',
      action: 'Öneriyi aç',
      href: '/reports/restock',
    }),
    ...row(i.buyboxLost, {
      kind: 'diger',
      title: `${i.buyboxLost} üründe Buybox kaybedildi`,
      sub: 'İlk sırada başka satıcı var',
      when: 'Buybox',
      tone: 'neutral',
      action: 'Fiyatı incele',
      href: '/buybox',
    }),
    ...row(i.integrationErrors, {
      kind: 'diger',
      title: `${i.integrationErrors} eşitleme başarısız`,
      sub: 'Son 7 gün',
      when: 'Hata',
      tone: 'red',
      action: 'Bağlantıları aç',
      href: '/integrations',
    }),
  ];
}
