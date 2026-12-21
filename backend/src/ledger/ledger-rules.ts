/** Pure rules of a manual ledger line; the DB repeats them as CHECK constraints. */
export const LEDGER_TYPES = ['INCOME', 'EXPENSE'] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

/** GENERAL = ordinary line; RETURN_SHIPPING = "İade dönen kargo bedeli" (a cost, never income). */
export const LEDGER_CATEGORIES = ['GENERAL', 'RETURN_SHIPPING'] as const;
export type LedgerCategory = (typeof LEDGER_CATEGORIES)[number];

export const MAX_AMOUNT = 99_999_999.99;
/** Backdating is allowed up to one year; future dates are not. */
export const MAX_BACKDATE_DAYS = 366;

export type LedgerCheck =
  | { ok: true }
  | { ok: false; code: string; message: string };

export function checkLedgerLine(
  input: {
    type: LedgerType;
    category: LedgerCategory;
    amount: number;
    entryDate: Date;
  },
  now: Date = new Date(),
): LedgerCheck {
  if (input.category === 'RETURN_SHIPPING' && input.type !== 'EXPENSE')
    return {
      ok: false,
      code: 'RETURN_SHIPPING_MUST_BE_EXPENSE',
      message: 'İade dönen kargo bedeli yalnızca gider olabilir',
    };
  if (
    !Number.isFinite(input.amount) ||
    input.amount <= 0 ||
    input.amount > MAX_AMOUNT
  )
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      message: 'Tutar 0’dan büyük olmalı',
    };
  const day = 86_400_000;
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const d = Date.UTC(
    input.entryDate.getUTCFullYear(),
    input.entryDate.getUTCMonth(),
    input.entryDate.getUTCDate(),
  );
  // Istanbul is ahead of UTC, so "today" there can be tomorrow in UTC: allow one day of slack.
  if (d > today + day)
    return {
      ok: false,
      code: 'FUTURE_DATE',
      message: 'Tarih gelecekte olamaz',
    };
  if (d < today - MAX_BACKDATE_DAYS * day)
    return {
      ok: false,
      code: 'OLD_DATE',
      message: 'Tarih en fazla 1 yıl öncesi olabilir',
    };
  return { ok: true };
}

/** Sum of the return-shipping lines: the figure the page shows as "İade dönen kargo bedeli". */
export function sumReturnShipping(
  rows: { type: string; category: string; amount: number }[],
): number {
  const cents = rows
    .filter((r) => r.category === 'RETURN_SHIPPING' && r.type === 'EXPENSE')
    .reduce((s, r) => s + Math.round(r.amount * 100), 0);
  return cents / 100;
}
