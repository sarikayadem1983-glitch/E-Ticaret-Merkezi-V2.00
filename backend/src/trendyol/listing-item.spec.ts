import { describe, expect, it } from 'vitest';
import {
  buildListingItems,
  type ListingProduct,
  variantImageIds,
} from './listing-item.js';

const product = (over: Partial<ListingProduct> = {}): ListingProduct => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Tişört',
  description: 'Pamuklu',
  vatRate: '10.00',
  brandId: 77,
  categoryId: 2,
  attributes: [
    {
      externalId: '47',
      required: true,
      variesByVariant: true,
      allowCustom: false,
      attributeId: 'color',
      values: [{ externalId: '10', name: 'Kırmızı' }],
    },
    {
      externalId: '50',
      required: true,
      variesByVariant: false,
      allowCustom: true,
      attributeId: null,
      values: [],
      productValue: { valueExternalId: null, value: 'Pamuk' },
    },
  ],
  variants: [
    {
      id: 'v1',
      sku: 'SKU-1',
      barcode: 'BR1',
      desi: '1.00',
      price: '199.90',
      quantity: 3,
      attributeValues: [{ attributeId: 'color', value: 'KIRMIZI' }],
      imageUrls: ['https://img.example/a.jpg'],
    },
  ],
  ...over,
});

describe('buildListingItems', () => {
  it('builds one item per variant with mapped attributes', () => {
    const { items, problems } = buildListingItems(product());
    expect(problems).toEqual([]);
    expect(items).toEqual([
      {
        barcode: 'BR1',
        title: 'Tişört',
        productMainId: '11111111111141118111111111111111',
        brandId: 77,
        categoryId: 2,
        quantity: 3,
        stockCode: 'SKU-1',
        dimensionalWeight: 1,
        description: 'Pamuklu',
        listPrice: 199.9,
        salePrice: 199.9,
        vatRate: 10,
        images: [{ url: 'https://img.example/a.jpg' }],
        attributes: [
          { attributeId: 47, attributeValueIds: [10] },
          { attributeId: 50, attributeValue: 'Pamuk' },
        ],
      },
    ]);
  });

  it('reports every missing field and builds nothing for that variant', () => {
    const { items, problems } = buildListingItems(
      product({
        description: '',
        vatRate: null,
        variants: [
          {
            id: 'v1',
            sku: 'S',
            barcode: null,
            desi: null,
            price: null,
            quantity: undefined,
            attributeValues: [],
            imageUrls: [],
          },
        ],
      }),
    );
    expect(items).toEqual([]);
    expect(problems.sort()).toEqual(
      [
        'BARCODE',
        'DESCRIPTION',
        'DESI',
        'IMAGE',
        'PRICE',
        'STOCK',
        'VAT',
        'ATTRIBUTE:47',
      ].sort(),
    );
  });

  it('refuses a value that is not in a closed list, and over-long fields', () => {
    const base = product();
    const { problems } = buildListingItems(
      product({
        name: 'x'.repeat(101),
        variants: [
          {
            ...base.variants[0],
            barcode: 'a b',
            attributeValues: [{ attributeId: 'color', value: 'Mor' }],
          },
        ],
      }),
    );
    expect(problems.sort()).toEqual(['ATTRIBUTE:47', 'BARCODE', 'TITLE']);
  });
});

describe('variantImageIds', () => {
  it("never shows another variant's picture, own ones first, at most 8", () => {
    const images = [
      { id: 'all', variantId: null },
      { id: 'red', variantId: 'r' },
      { id: 'blue', variantId: 'b' },
    ];
    expect(variantImageIds(images, 'r')).toEqual(['red', 'all']);
    expect(variantImageIds(images, 'b')).toEqual(['blue', 'all']);
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `${i}`,
      variantId: null,
    }));
    expect(variantImageIds(many, 'r')).toHaveLength(8);
  });
});
