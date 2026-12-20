import { describe, expect, it } from 'vitest';
import { backfillMessage } from './economics-backfill-button';

describe('backfillMessage', () => {
  it('says when nothing was missing', () => {
    expect(
      backfillMessage({
        processed: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        remaining: 0,
      }),
    ).toBe('Net kârı hesaplanmamış sipariş yok.');
  });
  it('lists the outcome and asks to press again while orders remain', () => {
    expect(
      backfillMessage({
        processed: 50,
        updated: 47,
        skipped: 2,
        failed: 1,
        remaining: 80,
      }),
    ).toBe(
      '47 siparişin net kârı hesaplandı, 2 sipariş kâra girmez, 1 sipariş hesaplanamadı, 80 sipariş kaldı, tekrar bas.',
    );
  });
});
