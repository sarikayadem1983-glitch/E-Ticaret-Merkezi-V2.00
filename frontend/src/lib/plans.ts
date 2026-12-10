import type { PlanCounts } from '@/hooks/queries';

export interface UsageRow {
  key: keyof PlanCounts;
  label: string;
  used: number;
  limit: number | null;
  /** 0–100; null when unlimited. */
  percent: number | null;
  /** At or over the limit. */
  full: boolean;
}

const LABELS: [keyof PlanCounts, string][] = [
  ['companies', 'Firma'],
  ['channelAccounts', 'Pazaryeri hesabı'],
  ['products', 'Ürün'],
  ['users', 'Kullanıcı'],
];

/** SUB-01: one row per limit, for the plan page. */
export function usageRows(limits: PlanCounts, usage: PlanCounts): UsageRow[] {
  return LABELS.map(([key, label]) => {
    const used = usage[key] ?? 0;
    const limit = limits[key];
    return {
      key,
      label,
      used,
      limit,
      percent: limit === null ? null : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100)),
      full: limit !== null && used >= limit,
    };
  });
}
