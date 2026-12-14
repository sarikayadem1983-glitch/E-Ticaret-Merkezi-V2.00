/** INT-TY-01b-2: local product data → Trendyol `v2/products` items. Pure. */

export interface ListingAttribute {
  externalId: string;
  required: boolean;
  variesByVariant: boolean;
  allowCustom: boolean;
  /** Local attribute a variant-level channel attribute is mapped to. */
  attributeId: string | null;
  values: { externalId: string; name: string }[];
  productValue?: { valueExternalId: string | null; value: string };
}

export interface ListingVariant {
  id: string;
  sku: string;
  barcode: string | null;
  desi: string | null;
  price: string | null;
  quantity: number | undefined;
  /** This variant's own pictures and the product-wide ones, never another variant's. */
  imageUrls: string[];
  attributeValues: { attributeId: string; value: string }[];
}

export interface ListingProduct {
  id: string;
  name: string;
  description: string | null;
  vatRate: string | null;
  brandId: number;
  categoryId: number;
  attributes: ListingAttribute[];
  variants: ListingVariant[];
}

export interface TrendyolCreateItem {
  barcode: string;
  title: string;
  productMainId: string;
  brandId: number;
  categoryId: number;
  quantity: number;
  stockCode: string;
  dimensionalWeight: number;
  description: string;
  listPrice: number;
  salePrice: number;
  vatRate: number;
  images: { url: string }[];
  attributes: {
    attributeId: number;
    attributeValueIds?: number[];
    attributeValue?: string;
  }[];
}

// Official limits (developers.trendyol.com, read 2026-12-14).
const BARCODE = /^[\p{L}\p{N}._-]{1,40}$/u;
const MAX_TITLE = 100;
const MAX_DESCRIPTION = 30_000;
const MAX_SKU = 100;
export const MAX_IMAGES = 8;

/** A variant shows its own pictures first, then the product-wide ones. */
export function variantImageIds(
  images: readonly { id: string; variantId: string | null }[],
  variantId: string,
): string[] {
  return [
    ...images.filter((i) => i.variantId === variantId),
    ...images.filter((i) => i.variantId === null),
  ]
    .slice(0, MAX_IMAGES)
    .map((i) => i.id);
}

const length = (s: string) => Array.from(s).length;
const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('tr-TR') === b.trim().toLocaleLowerCase('tr-TR');

/**
 * A product is all or nothing: one problem in any variant builds no item, so a
 * product is never half listed. `problems` are codes, without customer data.
 */
export function buildListingItems(p: ListingProduct): {
  items: TrendyolCreateItem[];
  problems: string[];
} {
  const problems = new Set<string>();
  const title = p.name.trim();
  const description = p.description?.trim() ?? '';
  if (!title || length(title) > MAX_TITLE) problems.add('TITLE');
  if (!description || length(description) > MAX_DESCRIPTION)
    problems.add('DESCRIPTION');
  if (p.vatRate === null) problems.add('VAT');
  if (p.variants.length === 0) problems.add('VARIANT');

  const items: TrendyolCreateItem[] = [];
  for (const v of p.variants) {
    if (v.imageUrls.length === 0) problems.add('IMAGE');
    if (!v.barcode || !BARCODE.test(v.barcode)) problems.add('BARCODE');
    if (length(v.sku) > MAX_SKU) problems.add('SKU');
    if (v.desi === null) problems.add('DESI');
    if (v.price === null || Number(v.price) <= 0) problems.add('PRICE');
    if (v.quantity === undefined) problems.add('STOCK');

    const attributes: TrendyolCreateItem['attributes'] = [];
    for (const a of p.attributes) {
      const attributeId = Number(a.externalId);
      let listed: string | null = null;
      let text = '';
      if (a.variesByVariant) {
        text =
          v.attributeValues.find((x) => x.attributeId === a.attributeId)
            ?.value ?? '';
        listed = a.values.find((x) => same(x.name, text))?.externalId ?? null;
      } else {
        listed = a.productValue?.valueExternalId ?? null;
        text = a.productValue?.value ?? '';
      }
      if (listed !== null) {
        attributes.push({ attributeId, attributeValueIds: [Number(listed)] });
      } else if (text && a.allowCustom) {
        attributes.push({ attributeId, attributeValue: text });
      } else if (a.required || text) {
        problems.add(`ATTRIBUTE:${a.externalId}`);
      }
    }

    items.push({
      barcode: v.barcode ?? '',
      title,
      productMainId: p.id.replaceAll('-', ''),
      brandId: p.brandId,
      categoryId: p.categoryId,
      quantity: v.quantity ?? 0,
      stockCode: v.sku,
      dimensionalWeight: Number(v.desi),
      description,
      listPrice: Number(v.price),
      salePrice: Number(v.price),
      vatRate: Math.round(Number(p.vatRate)),
      images: v.imageUrls.slice(0, MAX_IMAGES).map((url) => ({ url })),
      attributes,
    });
  }
  return { items: problems.size === 0 ? items : [], problems: [...problems] };
}
