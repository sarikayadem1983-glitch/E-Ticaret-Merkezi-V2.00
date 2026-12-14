import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * INT-TY-01b-2: permanent public address of one product image, so Trendyol can
 * fetch it. The token names the tenant and image and is signed; it grants that
 * one picture (which is published on the marketplace anyway) and nothing else.
 */
export interface ListingImageRef {
  tenantId: string;
  imageId: string;
}

export interface ListingImageConfig {
  baseUrl: string;
  secret: string;
}

/** Null unless both are set: an https base and a secret of at least 32 chars. */
export function listingImageConfig(
  env: Record<string, string | undefined>,
): ListingImageConfig | null {
  const baseUrl = (env.PUBLIC_IMAGE_BASE_URL ?? '').replace(/\/+$/, '');
  const secret = env.LISTING_IMAGE_SECRET ?? '';
  return baseUrl.startsWith('https://') && secret.length >= 32
    ? { baseUrl, secret }
    : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const mac = (secret: string, body: string) =>
  createHmac('sha256', secret).update(`listing-image:${body}`).digest();

export function signListingImage(secret: string, ref: ListingImageRef): string {
  const body = Buffer.from(`${ref.tenantId}.${ref.imageId}`).toString(
    'base64url',
  );
  return `${body}.${mac(secret, body).toString('base64url')}`;
}

export function verifyListingImage(
  secret: string,
  token: string,
): ListingImageRef | null {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(secret, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  const [tenantId, imageId] = Buffer.from(body, 'base64url')
    .toString()
    .split('.');
  return UUID.test(tenantId ?? '') && UUID.test(imageId ?? '')
    ? { tenantId, imageId }
    : null;
}
