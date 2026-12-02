import { describe, expect, it } from 'vitest';
import { groupClaims, REJECT_REASONS } from './trendyol-claims';

describe('Trendyol waiting claims (INT-TY-03c-2)', () => {
  it('groups items by claim without duplicates', () => {
    const groups = groupClaims([
      { claimId: 'c1', claimItemId: 'i1', orderNumber: '9', orderLineId: '8' },
      { claimId: 'c1', claimItemId: 'i2', orderNumber: '9', orderLineId: '8' },
      { claimId: 'c1', claimItemId: 'i1', orderNumber: '9', orderLineId: '8' },
      { claimId: 'c2', claimItemId: 'i3', orderNumber: '7', orderLineId: '6' },
    ]);
    expect(groups).toEqual([
      { claimId: 'c1', orderNumber: '9', itemIds: ['i1', 'i2'] },
      { claimId: 'c2', orderNumber: '7', itemIds: ['i3'] },
    ]);
  });

  it('offers only the reasons that need no attachment', () => {
    expect(REJECT_REASONS.map((r) => r.id)).toEqual([451, 1651]);
  });
});
