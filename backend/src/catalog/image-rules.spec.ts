import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkTrendyolImages, toTrendyolDerivative } from './image-rules.js';

const variants = [
  { id: 'v1', sku: 'SKU-1' },
  { id: 'v2', sku: 'SKU-2' },
];
const img = (
  id: string,
  variantId: string | null = null,
  width = 1200,
  height = 1800,
) => ({ id, variantId, width, height });

describe('checkTrendyolImages (IMG-02)', () => {
  it('has no issues for a large enough product-wide image', () => {
    expect(checkTrendyolImages([img('a')], variants)).toEqual([]);
  });

  it('reports each variant without an applicable image as an error', () => {
    const issues = checkTrendyolImages([img('a', 'v1')], variants);
    expect(issues).toEqual([
      expect.objectContaining({
        code: 'IMAGE_MISSING',
        severity: 'error',
        variantId: 'v2',
      }),
    ]);
    expect(issues[0].message).toContain('SKU-2');
  });

  it('warns only when fitting into 1200x1800 would enlarge the image', () => {
    const issues = checkTrendyolImages(
      [
        img('small', null, 1000, 1000),
        img('wide', null, 1200, 1200),
        img('tall', null, 500, 1800),
      ],
      variants,
    );
    expect(issues).toEqual([
      expect.objectContaining({
        code: 'IMAGE_LOW_RESOLUTION',
        severity: 'warning',
        imageId: 'small',
      }),
    ]);
  });

  it('warns once per variant over 8 applicable images', () => {
    const eight = Array.from({ length: 8 }, (_, i) => img(`p${i}`));
    expect(checkTrendyolImages(eight, variants)).toEqual([]);
    expect(checkTrendyolImages([...eight, img('x', 'v1')], variants)).toEqual([
      expect.objectContaining({
        code: 'IMAGE_COUNT_EXCEEDED',
        severity: 'warning',
        variantId: 'v1',
      }),
    ]);
  });
});

describe('toTrendyolDerivative (IMG-02)', () => {
  it('makes a 1200x1800 JPEG at 96 dpi, padded with white', async () => {
    const source = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    const out = await toTrendyolDerivative(source);
    expect(await sharp(out).metadata()).toMatchObject({
      format: 'jpeg',
      width: 1200,
      height: 1800,
      density: 96,
    });
    const { data } = await sharp(out)
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Transparent source and padding both become white.
    expect(data[0]).toBeGreaterThan(250);
    expect(data[900 * 1200 * 3 + 600 * 3]).toBeGreaterThan(250);
  });
});
