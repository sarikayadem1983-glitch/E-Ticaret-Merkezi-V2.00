import { describe, expect, it } from 'vitest';
import { claimFilesError, groupClaims, REJECT_REASONS } from './trendyol-claims';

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

  it('offers 451/1651 without files and the attachment reasons with files', () => {
    expect(REJECT_REASONS.filter((r) => !r.needsFile).map((r) => r.id)).toEqual([451, 1651]);
    expect(REJECT_REASONS.filter((r) => r.needsFile).map((r) => r.id)).toEqual([
      51, 151, 201, 401, 2051, 2079,
    ]);
  });

  it('checks the file selection per reason', () => {
    const png = { name: 'a.png', size: 1000, type: 'image/png' };
    expect(claimFilesError(451, [])).toBeNull();
    expect(claimFilesError(451, [png])).toMatch('dosya gönderilmez');
    expect(claimFilesError(51, [])).toMatch('en az bir');
    expect(claimFilesError(51, [png, png])).toBeNull();
    expect(claimFilesError(51, [png, png, png, png])).toMatch('En çok 3');
    expect(claimFilesError(51, [{ ...png, type: 'image/svg+xml' }])).toMatch('JPEG');
    expect(claimFilesError(51, [{ ...png, size: 5 * 1024 * 1024 + 1 }])).toMatch('5 MB');
  });
});
