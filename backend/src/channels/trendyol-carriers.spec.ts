import { describe, expect, it } from 'vitest';
import { carrierCode, TRENDYOL_CARRIERS } from './trendyol-carriers.js';

describe('carrierCode', () => {
  it.each([
    ['Yurtiçi Kargo', 'YKMP'],
    ['YURTİÇİ', 'YKMP'],
    ['Aras Kargo Marketplace', 'ARASMP'],
    ['SÜRAT KARGO', 'SURATMP'],
    ['KOLAY GELSIN', 'KOLAYGELSINMP'],
    ['Trendyol Express', 'TEXMP'],
    ['pttmp', 'PTTMP'],
  ])('reads %s', (name, code) => {
    expect(carrierCode(name)).toBe(code);
  });

  it('reads every label it shows', () => {
    for (const c of TRENDYOL_CARRIERS)
      expect(carrierCode(c.label)).toBe(c.code);
  });

  it.each([null, undefined, '', 'Kargo', 'MNG Kargo', 'constructor'])(
    'returns null for %s',
    (name) => {
      expect(carrierCode(name)).toBeNull();
    },
  );
});
