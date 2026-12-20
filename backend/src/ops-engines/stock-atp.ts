/** PH2-02: available-to-promise and stock-out forecast. Pure. */

/** ATP = on hand - reserved - safety, never below zero. */
export function atp(onHand: number, reserved: number, safety: number): number {
  return Math.max(0, onHand - reserved - safety);
}

/**
 * Average units sold per day over the window. `soldUnits` is the quantity over `days` days;
 * a non-positive window yields 0.
 */
export function salesVelocity(soldUnits: number, days = 14): number {
  if (!(days > 0) || !(soldUnits > 0)) return 0;
  return Math.round((soldUnits / days) * 100) / 100;
}

/** Whole days until ATP runs out; null when nothing is selling (no forecast). */
export function daysUntilStockout(
  available: number,
  velocityPerDay: number,
): number | null {
  if (!(velocityPerDay > 0)) return null;
  return Math.floor(available / velocityPerDay);
}

/** UI rule: under 5 days is critical. */
export function stockoutSeverity(
  days: number | null,
): 'critical' | 'warning' | 'ok' | 'none' {
  if (days === null) return 'none';
  if (days < 5) return 'critical';
  if (days < 14) return 'warning';
  return 'ok';
}
