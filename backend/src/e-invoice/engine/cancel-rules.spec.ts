import { describe, expect, it } from 'vitest';
import {
  buildCreditNoteLines,
  checkCancelEligibility,
  CreditNoteRuleError,
  EARSIV_CANCEL_DAYS,
  EFATURA_CANCEL_DAYS,
} from './cancel-rules.js';
import type { InvoiceLine } from './invoice-calc.js';

const LINES: InvoiceLine[] = [
  {
    name: 'Ürün A',
    sku: 'SKU-A',
    quantity: '2',
    unitPriceGross: '120.00',
    unitPriceNet: '100.00',
    vatRate: '20',
    discountGross: '0.00',
    lineNet: '200.00',
    lineVat: '40.00',
    lineGross: '240.00',
  },
  {
    name: 'Ürün B',
    sku: 'SKU-B',
    quantity: '1',
    unitPriceGross: '55.00',
    unitPriceNet: '50.00',
    vatRate: '10',
    discountGross: '5.00',
    lineNet: '50.00',
    lineVat: '5.00',
    lineGross: '55.00',
  },
];

describe('EFT-03 cancel-rules', () => {
  it('enforces 8-day window for e-Fatura and 7-day window for e-Arşiv', () => {
    const sent = new Date('2026-12-01T10:00:00+03:00');
    const day7 = new Date('2026-12-08T23:59:00+03:00');
    const day8 = new Date('2026-12-09T23:59:00+03:00');
    const day9 = new Date('2026-12-10T00:01:00+03:00');

    expect(EFATURA_CANCEL_DAYS).toBe(8);
    expect(EARSIV_CANCEL_DAYS).toBe(7);

    expect(
      checkCancelEligibility(
        { status: 'sent', kind: 'earsiv', sentAt: sent, cancelledAt: null },
        day7,
      ).allowed,
    ).toBe(true);
    expect(
      checkCancelEligibility(
        { status: 'sent', kind: 'earsiv', sentAt: sent, cancelledAt: null },
        day8,
      ),
    ).toMatchObject({ allowed: false, code: 'EINVOICE_CANCEL_WINDOW_EXPIRED' });

    expect(
      checkCancelEligibility(
        { status: 'sent', kind: 'efatura', sentAt: sent, cancelledAt: null },
        day8,
      ).allowed,
    ).toBe(true);
    expect(
      checkCancelEligibility(
        { status: 'sent', kind: 'efatura', sentAt: sent, cancelledAt: null },
        day9,
      ),
    ).toMatchObject({ allowed: false, code: 'EINVOICE_CANCEL_WINDOW_EXPIRED' });
  });

  it('rejects draft or already cancelled invoices', () => {
    expect(
      checkCancelEligibility({
        status: 'draft',
        kind: null,
        sentAt: null,
        cancelledAt: null,
      }),
    ).toMatchObject({ allowed: false, code: 'EINVOICE_NOT_SENT' });

    expect(
      checkCancelEligibility({
        status: 'cancelled',
        kind: 'earsiv',
        sentAt: new Date(),
        cancelledAt: new Date(),
      }),
    ).toMatchObject({ allowed: false, code: 'EINVOICE_ALREADY_CANCELLED' });
  });

  it('builds full and partial credit note lines preserving lineNet + lineVat = lineGross', () => {
    const full = buildCreditNoteLines(LINES);
    expect(full.lines).toHaveLength(2);
    expect(full.netTotal).toBe('250.00');
    expect(full.vatTotal).toBe('45.00');
    expect(full.grossTotal).toBe('295.00');
    expect(full.discountTotal).toBe('5.00');

    const partial = buildCreditNoteLines(LINES, [{ index: 0, quantity: 1 }]);
    expect(partial.lines).toHaveLength(1);
    expect(partial.lines[0].quantity).toBe('1');
    expect(partial.netTotal).toBe('100.00');
    expect(partial.vatTotal).toBe('20.00');
    expect(partial.grossTotal).toBe('120.00');
  });

  it('rejects duplicate, out-of-range or excessive quantities in credit notes', () => {
    expect(() =>
      buildCreditNoteLines(LINES, [{ index: 0, quantity: 3 }]),
    ).toThrow(CreditNoteRuleError);
    expect(() =>
      buildCreditNoteLines(LINES, [
        { index: 0, quantity: 1 },
        { index: 0, quantity: 1 },
      ]),
    ).toThrow(CreditNoteRuleError);
    expect(() =>
      buildCreditNoteLines(LINES, [{ index: 5, quantity: 1 }]),
    ).toThrow(CreditNoteRuleError);
  });
});
