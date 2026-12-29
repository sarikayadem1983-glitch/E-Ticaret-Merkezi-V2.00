import { describe, expect, it } from 'vitest';
import {
  isN11CancelReasonId,
  isN11ClaimRejectReasonId,
  N11_CANCEL_REASONS,
  N11_CLAIM_REJECT_REASONS,
  n11OrderActions,
  validateN11CancelQuantity,
} from './n11';

describe('n11 helpers (INT-N11-03b/c)', () => {
  it('lists the documented reasons', () => {
    expect(N11_CANCEL_REASONS.map((r) => r.id)).toEqual([61, 62, 63, 64, 65]);
    expect(N11_CLAIM_REJECT_REASONS.map((r) => r.id).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 21, 22, 41,
    ]);
    expect(isN11CancelReasonId(61)).toBe(true);
    expect(isN11CancelReasonId('61')).toBe(false);
    expect(isN11ClaimRejectReasonId(23)).toBe(false);
  });

  it('offers cancel only after approval', () => {
    expect(n11OrderActions('created')).toEqual(['approve', 'cargo']);
    expect(n11OrderActions('picking')).toEqual(['cargo', 'cancel']);
    expect(n11OrderActions('delivered')).toEqual(['cargo']);
    expect(n11OrderActions('cancelled')).toEqual([]);
  });

  it('accepts whole quantities up to the line quantity', () => {
    expect(validateN11CancelQuantity(' 2 ', 2)).toEqual({ ok: true, quantity: 2 });
    for (const bad of ['', '0', '3', '1.5', '-1', 'x']) {
      expect(validateN11CancelQuantity(bad, 2).ok).toBe(false);
    }
  });
});
