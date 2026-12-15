import { combinationCount, skuPrefix, slugify, variantLabel } from './catalog';

describe('catalog helpers', () => {
  it('counts combinations of the selected axes', () => {
    expect(combinationCount([])).toBe(0);
    expect(combinationCount([{ valueIds: ['a', 'b'] }, { valueIds: ['x', 'y', 'z'] }])).toBe(6);
    expect(combinationCount([{ valueIds: ['a'] }, { valueIds: [] }])).toBe(1);
  });

  it('labels a variant by its attributes', () => {
    expect(
      variantLabel({
        attributes: [
          { attributeId: '1', attributeName: 'Beden', valueId: 'a', value: 'XL' },
          { attributeId: '2', attributeName: 'Renk', valueId: 'b', value: 'Kırmızı' },
        ],
      }),
    ).toBe('Beden: XL · Renk: Kırmızı');
    expect(variantLabel({ attributes: [] })).toBe('');
  });

  it('suggests an ASCII SKU prefix', () => {
    expect(skuPrefix('Pamuklu Tişört İnce')).toBe('PAMUKLU-TISORT-INCE');
    expect(skuPrefix('!!!')).toBe('URUN');
  });
});

describe('slugify', () => {
  it('turns Turkish names into backend-valid slugs', () => {
    expect(slugify('Erkek Giyim')).toBe('erkek-giyim');
    expect(slugify('  Çocuk & Bebek Ürünleri!  ')).toBe('cocuk-bebek-urunleri');
    expect(slugify('İÇ ÇAMAŞIR')).toBe('ic-camasir');
    expect(slugify('Drone -- 4K')).toBe('drone-4k');
  });

  it('returns an empty string when nothing usable is left', () => {
    expect(slugify('!!!')).toBe('');
    expect(slugify('')).toBe('');
  });

  it('cuts to 160 characters without a trailing dash', () => {
    const s = slugify(`${'a'.repeat(158)} b`);
    expect(s.length).toBeLessThanOrEqual(160);
    expect(s.endsWith('-')).toBe(false);
  });
});
