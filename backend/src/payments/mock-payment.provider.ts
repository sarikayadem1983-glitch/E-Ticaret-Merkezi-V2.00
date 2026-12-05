import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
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

/** Webhooks older or newer than this are refused (replay protection). */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
export const SIGNATURE_HEADER = 'x-mock-signature';
export const TIMESTAMP_HEADER = 'x-mock-timestamp';

interface Session {
  input: CheckoutInput;
  status: PaymentStatus;
  providerPaymentId: string | null;
}

/**
 * SUB-02: in-memory stand-in for a real provider, for development and tests.
 * Never used in production (see payments.config). Webhooks are HMAC-SHA256
 * over `timestamp.body`, like most real providers.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly code = 'mock';
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly webhookSecret: string,
    private readonly now: () => number = Date.now,
  ) {
    if (webhookSecret.length < 32)
      throw new Error('Mock webhook secret en az 32 karakter');
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutSession> {
    assertCheckoutInput(input);
    const sessionId = `mock_${createHash('sha256')
      .update(`${input.tenantId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 24)}`;
    const existing = this.sessions.get(sessionId);
    if (existing) {
      // The same key with different terms is a caller bug, not a new payment.
      if (
        existing.input.amountKurus !== input.amountKurus ||
        existing.input.planCode !== input.planCode
      ) {
        throw new PaymentError('INVALID_INPUT');
      }
    } else {
      this.sessions.set(sessionId, {
        input,
        status: 'pending',
        providerPaymentId: null,
      });
    }
    const s = this.sessions.get(sessionId)!;
    return {
      sessionId,
      redirectUrl: `https://mock-payments.invalid/pay/${sessionId}`,
      status: s.status,
    };
  }

  getPayment(tenantId: string, sessionId: string): Promise<PaymentResult> {
    const s = this.sessions.get(sessionId);
    if (!s || s.input.tenantId !== tenantId)
      return Promise.reject(new PaymentError('NOT_FOUND'));
    return Promise.resolve({
      sessionId,
      status: s.status,
      amountKurus: s.input.amountKurus,
      providerPaymentId: s.providerPaymentId,
    });
  }

  /**
   * Test helper: the customer finishes (or fails) payment on the hosted page.
   * Returns the signed webhook the provider would send.
   */
  complete(
    sessionId: string,
    outcome: 'succeeded' | 'failed',
  ): { body: Buffer; headers: Record<string, string> } {
    const s = this.sessions.get(sessionId);
    if (!s) throw new PaymentError('NOT_FOUND');
    if (s.status === 'pending') {
      s.status = outcome;
      s.providerPaymentId =
        outcome === 'succeeded' ? `pay_${sessionId.slice(5)}` : null;
    }
    const event: PaymentWebhookEvent = {
      eventId: `evt_${sessionId.slice(5)}_${s.status}`,
      sessionId,
      status: s.status as 'succeeded' | 'failed',
      amountKurus: s.input.amountKurus,
      providerPaymentId: s.providerPaymentId,
    };
    return this.sign(Buffer.from(JSON.stringify(event)));
  }

  /** Signs a body as the provider would (exported for tests of tampering). */
  sign(
    body: Buffer,
    at = this.now(),
  ): { body: Buffer; headers: Record<string, string> } {
    const timestamp = String(at);
    return {
      body,
      headers: {
        [TIMESTAMP_HEADER]: timestamp,
        [SIGNATURE_HEADER]: this.mac(timestamp, body),
      },
    };
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): PaymentWebhookEvent {
    const invalid = () => new PaymentError('WEBHOOK_INVALID');
    const timestamp = headers[TIMESTAMP_HEADER] ?? '';
    const signature = headers[SIGNATURE_HEADER] ?? '';
    if (!/^\d{1,15}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature))
      throw invalid();
    if (Math.abs(this.now() - Number(timestamp)) > WEBHOOK_TOLERANCE_MS)
      throw invalid();
    const expected = Buffer.from(this.mac(timestamp, rawBody), 'hex');
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex')))
      throw invalid();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw invalid();
    }
    const e = parsed as Partial<PaymentWebhookEvent> | null;
    if (
      !e ||
      typeof e.eventId !== 'string' ||
      typeof e.sessionId !== 'string' ||
      (e.status !== 'succeeded' && e.status !== 'failed') ||
      !Number.isSafeInteger(e.amountKurus) ||
      (e.amountKurus as number) <= 0 ||
      (e.amountKurus as number) > MAX_AMOUNT_KURUS ||
      !(e.providerPaymentId === null || typeof e.providerPaymentId === 'string')
    ) {
      throw invalid();
    }
    return {
      eventId: e.eventId,
      sessionId: e.sessionId,
      status: e.status,
      amountKurus: e.amountKurus as number,
      providerPaymentId: e.providerPaymentId,
    };
  }

  private mac(timestamp: string, body: Buffer): string {
    return createHmac('sha256', this.webhookSecret)
      .update(timestamp)
      .update('.')
      .update(body)
      .digest('hex');
  }
}
