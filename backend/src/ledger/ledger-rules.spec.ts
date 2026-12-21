import { describe, expect, it } from 'vitest';
import { checkLedgerLine, sumReturnShipping } from './ledger-rules.js';

const now = new Date('2026-12-21T12:00:00Z');
const base = {
  type: 'EXPENSE' as const,
  category: 'GENERAL' as const,
  amount: 100,
  entryDate: new Date('2026-12-21T00:00:00Z'),
};

describe('checkLedgerLine', () => {
  it('accepts a normal expense', () => {
    expect(checkLedgerLine(base, now)).toEqual({ ok: true });
  });
  it('accepts return shipping as an expense', () => {
    expect(
      checkLedgerLine({ ...base, category: 'RETURN_SHIPPING' }, now).ok,
    ).toBe(true);
  });
  it('rejects return shipping as income', () => {
    const r = checkLedgerLine(
      { ...base, type: 'INCOME', category: 'RETURN_SHIPPING' },
      now,
    );
    expect(r).toMatchObject({
      ok: false,
      code: 'RETURN_SHIPPING_MUST_BE_EXPENSE',
    });
  });
  it.each([0, -5, NaN, Infinity, 100_000_000])(
    'rejects amount %s',
    (amount) => {
      expect(checkLedgerLine({ ...base, amount }, now)).toMatchObject({
        ok: false,
        code: 'INVALID_AMOUNT',
      });
    },
  );
  it('rejects future and too old dates, allows one day of timezone slack', () => {
    expect(
      checkLedgerLine(
        { ...base, entryDate: new Date('2026-12-22T00:00:00Z') },
        now,
      ).ok,
    ).toBe(true);
    expect(
      checkLedgerLine(
        { ...base, entryDate: new Date('2026-12-23T00:00:00Z') },
        now,
      ),
    ).toMatchObject({ code: 'FUTURE_DATE' });
    expect(
      checkLedgerLine(
        { ...base, entryDate: new Date('2025-12-01T00:00:00Z') },
        now,
      ),
    ).toMatchObject({ code: 'OLD_DATE' });
  });
});

describe('sumReturnShipping', () => {
  it('sums only return-shipping expenses without float drift', () => {
    expect(
      sumReturnShipping([
        { type: 'EXPENSE', category: 'RETURN_SHIPPING', amount: 0.1 },
        { type: 'EXPENSE', category: 'RETURN_SHIPPING', amount: 0.2 },
        { type: 'EXPENSE', category: 'GENERAL', amount: 50 },
        { type: 'INCOME', category: 'GENERAL', amount: 70 },
      ]),
    ).toBe(0.3);
  });
});
