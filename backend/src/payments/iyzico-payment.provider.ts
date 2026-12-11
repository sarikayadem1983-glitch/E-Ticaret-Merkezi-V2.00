import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  assertCheckoutInput,
  type CheckoutInput,
  type CheckoutSession,
  MAX_AMOUNT_KURUS,
  PaymentError,
  type PaymentProvider,
  type PaymentResult,
  type PaymentStatus,
  type PaymentWebhookEvent,
} from './payment-provider.js';

export const IYZICO_SANDBOX_URL = 'https://sandbox-api.iyzipay.com';
export const IYZICO_PROD_URL = 'https://api.iyzipay.com';
export const IYZICO_SIGNATURE_HEADER = 'x-iyz-signature-v3';
export const IYZICO_WEBHOOK_TOLERANCE_MS = 5 * 60_000;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SAFE_TENANT_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const REQUEST_TIMEOUT_MS = 15_000;

export interface IyzicoProviderOptions {
  apiKey: string;
  secretKey: string;
  baseUrl: string;
  /** Optional override; defaults to `secretKey` (iyzico signs v3 webhooks with merchant secretKey). */
  webhookSecret?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  randomKey?: () => string;
}

/** Integer kuruş -> exact "123.45" TRY string without floating-point arithmetic. */
export function kurusToTryString(amountKurus: number): string {
  if (!Number.isSafeInteger(amountKurus) || amountKurus <= 0 || amountKurus > MAX_AMOUNT_KURUS) {
    throw new PaymentError('INVALID_INPUT');
  }
  const lira = Math.floor(amountKurus / 100);
  const kurus = amountKurus % 100;
  return `${lira}.${String(kurus).padStart(2, '0')}`;
}

/**
 * Exact decimal string or finite number -> integer kuruş.
 * Accepts trailing zeros (e.g. "999.5000") and rejects >2 significant decimal places without silent rounding.
 */
export function tryAmountToKurus(raw: unknown): number | null {
  const s =
    typeof raw === 'string'
      ? raw.trim()
      : typeof raw === 'number' && Number.isFinite(raw)
        ? String(raw)
        : '';
  const m = /^(\d{1,9})(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = (m[2] ?? '').replace(/0+$/, '');
  if (frac.length > 2) return null;
  const lira = Number(m[1]);
  const kurus = Number(frac.padEnd(2, '0'));
  const total = lira * 100 + kurus;
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT_KURUS) return null;
  return total;
}

function isAllowedIyzicoRedirect(rawUrl: unknown, isProd: boolean): rawUrl is string {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username !== '' || u.password !== '' || u.port !== '') return false;
    const h = u.hostname.toLowerCase();
    if (isProd && h.startsWith('sandbox-')) return false;
    return (
      h === 'iyzipay.com' ||
      h.endsWith('.iyzipay.com') ||
      h === 'iyzico.com' ||
      h.endsWith('.iyzico.com')
    );
  } catch {
    return false;
  }
}

function getHeader(
  headers: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function safeHexEqual(aHex: string, bHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(aHex) || !/^[0-9a-f]{64}$/i.test(bHex)) return false;
  const a = Buffer.from(aHex.toLowerCase(), 'hex');
  const b = Buffer.from(bHex.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Computes iyzico Checkout Form webhook v3 signature (HMAC-SHA256 hex).
 * Formula: HMAC-SHA256(secretKey, secretKey + iyziEventType + iyziPaymentId + token + paymentConversationId + status)
 */
export function signIyzicoWebhookV3(
  secretKey: string,
  fields: {
    iyziEventType: string;
    iyziPaymentId: string;
    token: string;
    paymentConversationId: string;
    status: string;
  },
): string {
  const payload = `${secretKey}${fields.iyziEventType}${fields.iyziPaymentId}${fields.token}${fields.paymentConversationId}${fields.status}`;
  return createHmac('sha256', secretKey).update(payload, 'utf8').digest('hex');
}

/**
 * SUB-02: iyzico Hosted Checkout Form adapter (PCI-DSS SAQ-A; card data never enters our backend).
 * Implements IYZWSv2 request signing, immutable `basketId`-based tenant isolation on lookup,
 * strict redirect URL validation, and constant-time HMAC-SHA256 webhook v3 verification.
 */
export class IyzicoPaymentProvider implements PaymentProvider {
  readonly code = 'iyzico';
  private readonly apiKey: string;
  private readonly secretKey: string;
  private readonly baseUrl: string;
  private readonly webhookSecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly randomKey: () => string;

  constructor(opts: IyzicoProviderOptions) {
    if (!opts.apiKey || opts.apiKey.length < 16) {
      throw new Error('IYZICO_API_KEY en az 16 karakter olmalı');
    }
    if (!opts.secretKey || opts.secretKey.length < 16) {
      throw new Error('IYZICO_SECRET_KEY en az 16 karakter olmalı');
    }
    const effectiveWebhookSecret = (opts.webhookSecret ?? opts.secretKey).trim();
    if (effectiveWebhookSecret.length < 16) {
      throw new Error('iyzico webhook imzalama anahtarı en az 16 karakter olmalı');
    }
    if (opts.baseUrl !== IYZICO_SANDBOX_URL && opts.baseUrl !== IYZICO_PROD_URL) {
      throw new Error(`IYZICO_BASE_URL izin listesinde değil: ${opts.baseUrl}`);
    }
    this.apiKey = opts.apiKey;
    this.secretKey = opts.secretKey;
    this.baseUrl = opts.baseUrl;
    this.webhookSecret = effectiveWebhookSecret;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.randomKey = opts.randomKey ?? (() => `${this.now()}${randomBytes(4).toString('hex')}`);
  }

  private signRequest(uriPath: string, bodyJson: string): { auth: string; rnd: string } {
    const rnd = this.randomKey();
    const signature = createHmac('sha256', this.secretKey)
      .update(`${rnd}${uriPath}${bodyJson}`, 'utf8')
      .digest('hex');
    const token = Buffer.from(
      `apiKey:${this.apiKey}&randomKey:${rnd}&signature:${signature}`,
      'utf8',
    ).toString('base64');
    return { auth: `IYZWSv2 ${token}`, rnd };
  }

  private async postJson(
    uriPath: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const bodyJson = JSON.stringify(payload);
    const { auth, rnd } = this.signRequest(uriPath, bodyJson);

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${uriPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: auth,
          'x-iyzi-rnd': rnd,
        },
        body: bodyJson,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }

    if (!res.ok) {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }
    return parsed as Record<string, unknown>;
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutSession> {
    assertCheckoutInput(input);
    if (!SAFE_TENANT_ID_RE.test(input.tenantId)) {
      throw new PaymentError('INVALID_INPUT');
    }
    const price = kurusToTryString(input.amountKurus);
    const conversationId = `${input.tenantId}:${input.idempotencyKey}`;
    // Immutable checkout field bound to tenantId (iyzico echoes lookup conversationId, never basketId).
    const basketId = `${input.tenantId}:${input.planCode}`;
    const nameParts = input.customer.name.trim().split(/\s+/);
    const firstName = nameParts[0] || 'Musteri';
    const lastName = nameParts.slice(1).join(' ') || firstName;

    const res = await this.postJson('/payment/iyzipos/checkoutform/initialize/auth/ecom', {
      locale: 'tr',
      conversationId,
      price,
      paidPrice: price,
      currency: input.currency,
      basketId,
      paymentGroup: 'SUBSCRIPTION',
      callbackUrl: input.returnUrl,
      buyer: {
        id: input.tenantId,
        name: firstName,
        surname: lastName,
        email: input.customer.email,
        identityNumber: '11111111111',
        ip: '127.0.0.1',
        registrationAddress: 'Turkiye',
        city: 'Istanbul',
        country: 'Turkey',
      },
      billingAddress: {
        contactName: input.customer.name.trim(),
        city: 'Istanbul',
        country: 'Turkey',
        address: 'Turkiye',
      },
      basketItems: [
        {
          id: input.planCode,
          name: `Abonelik Paketi (${input.planCode})`,
          category1: 'SaaS',
          itemType: 'VIRTUAL',
          price,
        },
      ],
    });

    const token = typeof res.token === 'string' ? res.token.trim() : '';
    const isProd = this.baseUrl === IYZICO_PROD_URL;
    if (
      res.status !== 'success' ||
      !SESSION_ID_RE.test(token) ||
      !isAllowedIyzicoRedirect(res.paymentPageUrl, isProd)
    ) {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }

    return {
      sessionId: token,
      redirectUrl: res.paymentPageUrl,
      status: 'pending',
    };
  }

  async getPayment(tenantId: string, sessionId: string): Promise<PaymentResult> {
    if (!SAFE_TENANT_ID_RE.test(tenantId) || !SESSION_ID_RE.test(sessionId)) {
      throw new PaymentError('NOT_FOUND');
    }

    const res = await this.postJson('/payment/iyzipos/checkoutform/auth/ecom/detail', {
      locale: 'tr',
      conversationId: `lookup-${this.randomKey()}`,
      token: sessionId,
    });

    if (res.status !== 'success') {
      throw new PaymentError('NOT_FOUND');
    }

    // Strict tenant isolation against immutable checkout `basketId` (`<tenantId>:<planCode>`),
    // NOT the echoed lookup `conversationId`.
    const basketId = typeof res.basketId === 'string' ? res.basketId : '';
    if (!basketId.startsWith(`${tenantId}:`)) {
      throw new PaymentError('NOT_FOUND');
    }

    const amountKurus = tryAmountToKurus(res.paidPrice ?? res.price);
    if (amountKurus === null) {
      throw new PaymentError('PROVIDER_UNAVAILABLE');
    }

    const rawPayStatus =
      typeof res.paymentStatus === 'string' ? res.paymentStatus.trim().toUpperCase() : '';
    let status: PaymentStatus;
    if (rawPayStatus === 'SUCCESS') status = 'succeeded';
    else if (rawPayStatus === 'FAILURE') status = 'failed';
    else status = 'pending';

    const providerPaymentId =
      typeof res.paymentId === 'string' && res.paymentId.trim().length > 0
        ? res.paymentId.trim()
        : null;

    return {
      sessionId,
      status,
      amountKurus,
      providerPaymentId,
    };
  }

  /**
   * Verifies iyzico v3 Checkout Form webhook signature (`x-iyz-signature-v3`).
   *
   * Security notes:
   * - iyzico v3 HMAC covers ONLY `(iyziEventType, iyziPaymentId, token, paymentConversationId, status)`.
   * - Amount is NOT signed by iyzico webhooks; therefore `amountKurus` is returned as `0` and callers
   *   MUST reconcile the authoritative amount and state via `getPayment(tenantId, sessionId)` before
   *   activating a subscription.
   * - `iyziEventTime` is required as defense-in-depth, but because it is unsigned callers MUST also
   *   enforce durable deduplication on `eventId`.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): PaymentWebhookEvent {
    const sig = getHeader(headers, IYZICO_SIGNATURE_HEADER);
    if (!sig || !Buffer.isBuffer(rawBody) || rawBody.length === 0 || rawBody.length > 256 * 1024) {
      throw new PaymentError('WEBHOOK_INVALID');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new PaymentError('WEBHOOK_INVALID');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new PaymentError('WEBHOOK_INVALID');
    }
    const p = parsed as Record<string, unknown>;

    const iyziEventType = typeof p.iyziEventType === 'string' ? p.iyziEventType : '';
    const iyziPaymentId =
      typeof p.iyziPaymentId === 'string'
        ? p.iyziPaymentId
        : typeof p.iyziPaymentId === 'number'
          ? String(p.iyziPaymentId)
          : '';
    const token = typeof p.token === 'string' ? p.token : '';
    const paymentConversationId =
      typeof p.paymentConversationId === 'string' ? p.paymentConversationId : '';
    const rawStatus = typeof p.status === 'string' ? p.status : '';

    if (
      !iyziEventType ||
      !iyziPaymentId ||
      !SESSION_ID_RE.test(token) ||
      !paymentConversationId ||
      !rawStatus
    ) {
      throw new PaymentError('WEBHOOK_INVALID');
    }

    // Fail-closed event-time check (defense-in-depth; callers must still deduplicate on eventId).
    const eventMs = Number(p.iyziEventTime);
    if (
      p.iyziEventTime === undefined ||
      !Number.isSafeInteger(eventMs) ||
      Math.abs(this.now() - eventMs) > IYZICO_WEBHOOK_TOLERANCE_MS
    ) {
      throw new PaymentError('WEBHOOK_INVALID');
    }

    const expected = signIyzicoWebhookV3(this.webhookSecret, {
      iyziEventType,
      iyziPaymentId,
      token,
      paymentConversationId,
      status: rawStatus,
    });
    if (!safeHexEqual(sig.trim(), expected)) {
      throw new PaymentError('WEBHOOK_INVALID');
    }

    const upperStatus = rawStatus.trim().toUpperCase();
    let status: Exclude<PaymentStatus, 'pending'>;
    if (upperStatus === 'SUCCESS') status = 'succeeded';
    else if (upperStatus === 'FAILURE') status = 'failed';
    else throw new PaymentError('WEBHOOK_INVALID');

    const eventId = `iyz_${iyziEventType}_${iyziPaymentId}_${upperStatus}`;

    return {
      eventId,
      sessionId: token,
      status,
      // Unsigned in iyzico v3 webhooks; caller must reconcile authoritative amount via getPayment().
      amountKurus: 0,
      providerPaymentId: iyziPaymentId,
    };
  }
}
