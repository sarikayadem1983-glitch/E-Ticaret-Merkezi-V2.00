import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * INT-04: Trendyol does not sign webhooks; it sends back the API key given at
 * registration (`x-api-key`). The key is derived per account from one server
 * secret, so nothing is stored and a leaked key names one account only.
 * The address must not contain "trendyol" (the marketplace refuses it).
 */
export interface WebhookConfig {
  baseUrl: string;
  secret: string;
}

/** Null unless both are set: an https base and a secret of at least 32 chars. */
export function webhookConfig(
  env: Record<string, string | undefined>,
): WebhookConfig | null {
  const baseUrl = (env.PUBLIC_WEBHOOK_BASE_URL ?? '').replace(/\/+$/, '');
  const secret = env.WEBHOOK_SECRET ?? '';
  return baseUrl.startsWith('https://') && secret.length >= 32
    ? { baseUrl, secret }
    : null;
}

/** Public address: the BFF route that forwards to the backend. */
export const webhookPath = (tenantId: string, accountId: string) =>
  `/api/hooks/ty/${tenantId}/${accountId}`;

export function webhookKey(
  secret: string,
  tenantId: string,
  accountId: string,
): string {
  return createHmac('sha256', secret)
    .update(`order-webhook:${tenantId}:${accountId}`)
    .digest('base64url');
}

export function webhookKeyMatches(
  secret: string,
  tenantId: string,
  accountId: string,
  given: string | undefined,
): boolean {
  const expected = Buffer.from(webhookKey(secret, tenantId, accountId));
  const actual = Buffer.from(given ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
