import { describe, expect, it } from 'vitest';
import {
  HEPSIBURADA_CANCEL_REASONS,
  HEPSIBURADA_CLAIM_FINALIZE_OPTIONS,
  HEPSIBURADA_CLAIM_REJECT_REASONS,
  hepsiburadaOrderActions,
  isHepsiburadaCancelReasonId,
  isHepsiburadaClaimRejectReason,
  isValidClaimRejectStatement,
  validateHepsiburadaPackageInput,
  validateHepsiburadaShipInput,
} from './hepsiburada';
import { canCargoLabel } from './order-actions';
import type { Order } from './types';

function mockOrder(overrides: Partial<Order>): Order {
  return {
    id: '3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
    companyId: '3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
    channel: 'hepsiburada',
    channelAccountId: null,
    externalOrderNo: 'HB-1001',
    status: 'created',
    currency: 'TRY',
    subtotal: '100.00',
    discountTotal: '0.00',
    channelDiscountTotal: '0.00',
    shippingTotal: '0.00',
    total: '100.00',
    orderedAt: '2026-12-27T10:00:00Z',
    cargoProvider: 'HepsiJet',
    trackingNo: 'HJ123456',
    trackingUrl: null,
    netProfit: null,
    profitMargin: null,
    exceptionType: null,
    slaDeadline: null,
    invoiceHoldAt: null,
    invoiceHoldNote: null,
    suggestedCarrier: null,
    suggestedCarrierNote: null,
    createdAt: '2026-12-27T10:00:00Z',
    updatedAt: '2026-12-27T10:00:00Z',
    ...overrides,
  };
}

describe('Hepsiburada constants and helpers (INT-HB-03b/c)', () => {
  it('lists all eight Hepsiburada cancel reason IDs with Turkish labels', () => {
    expect(HEPSIBURADA_CANCEL_REASONS.map((r) => r.id)).toEqual([
      12, 21, 30, 80, 81, 82, 83, 2023,
    ]);
    for (const r of HEPSIBURADA_CANCEL_REASONS) {
      expect(r.label).toMatch(/\S/);
      expect(isHepsiburadaCancelReasonId(r.id)).toBe(true);
    }
    expect(isHepsiburadaCancelReasonId(0)).toBe(false);
    expect(isHepsiburadaCancelReasonId(500)).toBe(false);
    expect(isHepsiburadaCancelReasonId('12')).toBe(false);
  });

  it('lists all seven claim reject reasons with Turkish labels', () => {
    expect(HEPSIBURADA_CLAIM_REJECT_REASONS).toEqual([
      { code: 'CustomerReturnedWrongItem', label: 'Yanlış ürün iade edildi' },
      { code: 'ProductIsDamaged', label: 'Ürün hasarlı' },
      { code: 'MissingQuantity', label: 'Eksik adet' },
      { code: 'ProductNotDefective', label: 'Ürün kusurlu değil' },
      { code: 'ProductSentComplete', label: 'Ürün eksiksiz gönderildi' },
      {
        code: 'MissingItemOrPartCannotBeSupplied',
        label: 'Eksik ürün/parça tedarik edilemiyor',
      },
      { code: 'Other', label: 'Diğer' },
    ]);
    for (const r of HEPSIBURADA_CLAIM_REJECT_REASONS) {
      expect(isHepsiburadaClaimRejectReason(r.code)).toBe(true);
    }
    expect(isHepsiburadaClaimRejectReason('Unknown')).toBe(false);
    expect(HEPSIBURADA_CLAIM_FINALIZE_OPTIONS.map((o) => o.value)).toEqual(['Refund', 'Change']);
  });

  it('maps local order statuses to allowed Hepsiburada actions', () => {
    for (const s of ['created', 'picking', 'unpacked', 'invoiced'] as const) {
      expect(hepsiburadaOrderActions(s)).toEqual([
        'package',
        'unpack',
        'carrier',
        'label',
        'ship',
        'cancel',
      ]);
    }
    for (const s of ['shipped', 'undelivered'] as const) {
      expect(hepsiburadaOrderActions(s)).toEqual(['deliver', 'label']);
    }
    for (const s of [
      'awaiting',
      'repack',
      'at_collection_point',
      'delivered',
      'cancelled',
      'unsupplied',
      'returned',
    ] as const) {
      expect(hepsiburadaOrderActions(s)).toEqual([]);
    }
  });

  it('validates optional package inputs (parcelQuantity 1-99, deci 0<x<=1000)', () => {
    expect(validateHepsiburadaPackageInput('', '')).toEqual({ ok: true, payload: {} });
    expect(validateHepsiburadaPackageInput('2', '3.5')).toEqual({
      ok: true,
      payload: { parcelQuantity: 2, deci: 3.5 },
    });
    expect(validateHepsiburadaPackageInput('1', '12,5')).toEqual({
      ok: true,
      payload: { parcelQuantity: 1, deci: 12.5 },
    });
    expect(validateHepsiburadaPackageInput('99', '1000')).toEqual({
      ok: true,
      payload: { parcelQuantity: 99, deci: 1000 },
    });
    expect(validateHepsiburadaPackageInput('0', '').ok).toBe(false);
    expect(validateHepsiburadaPackageInput('100', '').ok).toBe(false);
    expect(validateHepsiburadaPackageInput('1.5', '').ok).toBe(false);
    expect(validateHepsiburadaPackageInput('', '0').ok).toBe(false);
    expect(validateHepsiburadaPackageInput('', '-2').ok).toBe(false);
    expect(validateHepsiburadaPackageInput('', '1000.1').ok).toBe(false);
  });

  it('validates seller-managed ship inputs (trackingNumber 1-64, optional https URL)', () => {
    expect(validateHepsiburadaShipInput('  TRK-123  ', '')).toEqual({
      ok: true,
      payload: { trackingNumber: 'TRK-123' },
    });
    expect(validateHepsiburadaShipInput('TRK-123', 'https://kargo.example/t/1')).toEqual({
      ok: true,
      payload: { trackingNumber: 'TRK-123', trackingUrl: 'https://kargo.example/t/1' },
    });
    expect(validateHepsiburadaShipInput('   ', '').ok).toBe(false);
    expect(validateHepsiburadaShipInput('a'.repeat(65), '').ok).toBe(false);
    expect(validateHepsiburadaShipInput('TRK-123', 'http://kargo.example/t/1').ok).toBe(false);
    expect(validateHepsiburadaShipInput('TRK-123', 'javascript:alert(1)').ok).toBe(false);
  });

  it('validates claim reject statement length (1-500)', () => {
    expect(isValidClaimRejectStatement('')).toBe(false);
    expect(isValidClaimRejectStatement('   ')).toBe(false);
    expect(isValidClaimRejectStatement('Ürün hasarlı geldi')).toBe(true);
    expect(isValidClaimRejectStatement('a'.repeat(500))).toBe(true);
    expect(isValidClaimRejectStatement('a'.repeat(501))).toBe(false);
  });

  it('never allows Trendyol cargo-label endpoint for Hepsiburada orders even with trackingNo', () => {
    expect(canCargoLabel(mockOrder({ channel: 'hepsiburada', trackingNo: 'HJ123' }))).toBe(false);
    expect(canCargoLabel(mockOrder({ channel: 'trendyol', trackingNo: 'TY123' }))).toBe(true);
    expect(canCargoLabel(mockOrder({ channel: 'trendyol', trackingNo: null }))).toBe(false);
  });
});
