import { describe, expect, it } from 'vitest';
import { backfillMessage } from './economics-backfill-button';

describe('backfillMessage', () => {
  it('says when nothing was missing', () => {
    expect(
      backfillMessage({
        processed: 0,
        updated: 0,
        skipped: 0,
        missingCost: 0,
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
        missingCost: 0,
        failed: 1,
        remaining: 80,
      }),
    ).toBe(
      '47 siparişin net kârı hesaplandı, 2 sipariş kâra girmez, 1 sipariş hesaplanamadı, 80 sipariş kaldı, tekrar bas.',
    );
  });
  it('names orders whose purchase cost is missing', () => {
    expect(
      backfillMessage({
        processed: 35,
        updated: 1,
        skipped: 0,
        missingCost: 34,
        failed: 0,
        remaining: 34,
      }),
    ).toBe(
      '1 siparişin net kârı hesaplandı, 34 siparişte alış maliyeti eksik (maliyeti girip tekrar dene).',
    );
  });
  it('asks to press again only for orders this batch did not reach', () => {
    expect(
      backfillMessage({
        processed: 50,
        updated: 10,
        skipped: 0,
        missingCost: 40,
        failed: 0,
        remaining: 90,
      }),
    ).toBe(
      '10 siparişin net kârı hesaplandı, 40 siparişte alış maliyeti eksik (maliyeti girip tekrar dene), 50 sipariş kaldı, tekrar bas.',
    );
  });
});
