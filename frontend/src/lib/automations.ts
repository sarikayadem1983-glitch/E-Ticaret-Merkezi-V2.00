/** AIE-03 price rules: the backend enforces the same percent bounds. */
const PERCENT = /^-?(0|[1-9]\d{0,2})(\.\d{1,2})?$/;

/** "-12,5" → "-12.5"; null when not a percent between -50 and 100. */
export function parsePercent(input: string): string | null {
  const s = input.trim().replace(',', '.').replace(/^\+/, '');
  if (!PERCENT.test(s)) return null;
  const n = Number(s);
  return n >= -50 && n <= 100 ? s : null;
}

export function describeRule(rule: {
  channel: string;
  stockOperator: 'lte' | 'gte';
  stockThreshold: number;
  stockBasis?: 'sellable' | 'atp';
  percent: string;
}): string {
  const condition = rule.stockOperator === 'lte' ? 'veya altındaysa' : 'veya üstündeyse';
  const negative = rule.percent.startsWith('-');
  const value = rule.percent
    .replace('-', '')
    .replace(/\.?0+$/, (zeros) => (rule.percent.includes('.') ? '' : zeros))
    .replace('.', ',');
  const change = value === '0' ? '' : ` ${negative ? '-' : '+'}%${value}`;
  const stockLabel = rule.stockBasis === 'atp' ? 'ATP stok' : 'Stok';
  return `${stockLabel} ${rule.stockThreshold} ${condition} ${rule.channel} fiyatı = liste fiyatı${change}`;
}
