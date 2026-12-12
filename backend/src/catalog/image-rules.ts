import sharp from 'sharp';
import { MAX_IMAGE_PIXELS } from './image-processing.js';

/**
 * IMG-02. Trendyol image rules:
 * https://developers.trendyol.com/tr/v3.0/docs/product-create-v2
 */
export const TRENDYOL_IMAGE = {
  width: 1200,
  height: 1800,
  density: 96,
  maxPerVariant: 8,
};

export interface ImageIssue {
  code: 'IMAGE_MISSING' | 'IMAGE_LOW_RESOLUTION' | 'IMAGE_COUNT_EXCEEDED';
  severity: 'error' | 'warning';
  message: string;
  imageId?: string;
  variantId?: string;
}

interface CheckedImage {
  id: string;
  variantId: string | null;
  width: number;
  height: number;
}

/** A variant gets its own images plus the ones bound to the whole product. */
export function checkTrendyolImages(
  images: CheckedImage[],
  variants: { id: string; sku: string }[],
): ImageIssue[] {
  const { width, height, maxPerVariant } = TRENDYOL_IMAGE;
  const issues: ImageIssue[] = [];
  for (const variant of variants) {
    const count = images.filter(
      (i) => i.variantId === null || i.variantId === variant.id,
    ).length;
    if (count === 0) {
      issues.push({
        code: 'IMAGE_MISSING',
        severity: 'error',
        message: `${variant.sku}: görsel yok`,
        variantId: variant.id,
      });
    } else if (count > maxPerVariant) {
      issues.push({
        code: 'IMAGE_COUNT_EXCEEDED',
        severity: 'warning',
        message: `${variant.sku}: ${count} görsel var, yalnızca ilk ${maxPerVariant} gönderilir`,
        variantId: variant.id,
      });
    }
  }
  images.forEach((image, index) => {
    if (Math.min(width / image.width, height / image.height) <= 1) return;
    issues.push({
      code: 'IMAGE_LOW_RESOLUTION',
      severity: 'warning',
      message: `Görsel ${index + 1}: ${image.width}x${image.height} düşük çözünürlüklü, ${width}x${height} için büyütülür`,
      imageId: image.id,
    });
  });
  return issues;
}

/** 1200x1800 JPEG, the whole picture kept and padded with white. */
export function toTrendyolDerivative(input: Buffer): Promise<Buffer> {
  const { width, height, density } = TRENDYOL_IMAGE;
  return sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
    .flatten({ background: '#ffffff' })
    .resize(width, height, { fit: 'contain', background: '#ffffff' })
    .withMetadata({ density })
    .jpeg({ quality: 90 })
    .toBuffer();
}
