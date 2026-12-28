export type ExceptionType =
  | 'SLA_CRITICAL'
  | 'LOSS_ORDER'
  | 'MISSING_ADDRESS'
  | 'STOCK_CONFLICT'
  | 'RULE_FLAG';

export const EXCEPTION_LABEL: Record<
  ExceptionType,
  { text: string; tone: string }
> = {
  SLA_CRITICAL: { text: 'SLA kritik', tone: 'bg-red-50 text-red-700' },
  STOCK_CONFLICT: {
    text: 'Stok çakışması',
    tone: 'bg-amber-50 text-amber-700',
  },
  MISSING_ADDRESS: { text: 'Eksik adres', tone: 'bg-amber-50 text-amber-700' },
  LOSS_ORDER: { text: 'Zararına sipariş', tone: 'bg-red-50 text-red-700' },
  RULE_FLAG: { text: 'Kural uyarısı', tone: 'bg-indigo-50 text-indigo-700' },
};

const UNKNOWN_EXCEPTION = {
  text: 'Uyarı',
  tone: 'bg-slate-100 text-slate-700',
};

/** Safe lookup for exception badges so an unknown backend type never crashes the queue. */
export function exceptionBadge(type: string): { text: string; tone: string } {
  if (Object.hasOwn(EXCEPTION_LABEL, type)) {
    return EXCEPTION_LABEL[type as ExceptionType];
  }
  return {
    text: type || UNKNOWN_EXCEPTION.text,
    tone: UNKNOWN_EXCEPTION.tone,
  };
}

/** Time left (negative when late), as "2 sa 10 dk", "35 dk gecikti" or, from two days on, "16 gün gecikti". */
export function timeLeft(deadline: string | null, now: number): string {
  if (!deadline) return '—';
  const mins = Math.round((new Date(deadline).getTime() - now) / 60_000);
  const abs = Math.abs(mins);
  const text =
    abs >= 2 * 24 * 60 ? `${Math.floor(abs / (24 * 60))} gün` :
    abs >= 60 ? `${Math.floor(abs / 60)} sa ${abs % 60} dk` : `${abs} dk`;
  return mins < 0 ? `${text} gecikti` : text;
}
