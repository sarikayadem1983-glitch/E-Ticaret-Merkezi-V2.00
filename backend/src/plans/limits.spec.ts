import { describe, expect, it } from 'vitest';
import { quotaPeriod } from '../e-invoice/e-invoice.service.js';
import { monthlyInvoiceQuota, seatLimits } from './products.catalog.js';

const free = { companies: 1, users: 2 };
const business = { companies: null, users: null };

describe('FKC-05 effective limits (docs/FATURAKES_CLOUD.md §7)', () => {
  it('PazarVision only: the PazarVision plan', () => {
    expect(
      seatLimits({ pazarvisionEnabled: true, faturakesPlan: null }, free),
    ).toEqual(free);
  });

  it('FaturaKes only: the FaturaKes package, whatever tenants.plan says', () => {
    expect(
      seatLimits(
        { pazarvisionEnabled: false, faturakesPlan: 'fk-trial' },
        business,
      ),
    ).toEqual({
      companies: 1,
      users: 2,
    });
  });

  it('both products: the higher of the two; unlimited is the highest', () => {
    expect(
      seatLimits({ pazarvisionEnabled: true, faturakesPlan: 'fk-pro' }, free),
    ).toEqual({
      companies: 3,
      users: 10,
    });
    expect(
      seatLimits(
        { pazarvisionEnabled: true, faturakesPlan: 'fk-trial' },
        business,
      ),
    ).toEqual(business);
  });

  it('unknown FaturaKes code grants nothing (falls back to PazarVision)', () => {
    expect(
      seatLimits(
        { pazarvisionEnabled: true, faturakesPlan: 'fk-legacy' },
        free,
      ),
    ).toEqual(free);
  });

  it('invoice quota comes only from the FaturaKes package', () => {
    expect(
      monthlyInvoiceQuota({ pazarvisionEnabled: true, faturakesPlan: null }),
    ).toBeNull();
    expect(
      monthlyInvoiceQuota({
        pazarvisionEnabled: true,
        faturakesPlan: 'fk-trial',
      }),
    ).toBe(50);
    expect(
      monthlyInvoiceQuota({
        pazarvisionEnabled: false,
        faturakesPlan: 'fk-legacy',
      }),
    ).toBeNull();
  });

  it('quota period is the calendar month in Europe/Istanbul', () => {
    // 2026-12-31 21:30 UTC is already 2027-01-01 00:30 in Istanbul (UTC+3).
    expect(quotaPeriod(new Date('2026-12-31T21:30:00Z'))).toBe('2027-01');
    expect(quotaPeriod(new Date('2026-12-31T20:59:00Z'))).toBe('2026-12');
  });
});
