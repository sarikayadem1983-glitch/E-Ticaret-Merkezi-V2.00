/**
 * SUB-02 (provider-independent part): the contract every payment provider
 * adapter implements (iyzico, PayTR, … later; `mock` now). Card data never
 * enters our system: the customer pays on the provider's hosted page and we
 * only keep the provider's ids (PCI scope stays with the provider).
 * Amounts are integer kuruş (1 TRY = 100), never floats.
 */
export type PaymentStatus = 'pending' | 'succeeded' | 'failed';

export interface CheckoutInput {
  tenantId: string;
  /** Plan being bought (plans.catalog code). */
  planCode: string;
  amountKurus: number;
  currency: 'TRY';
  customer: { email: string; name: string };
  /** Same key → same checkout (no double charge on retries). */
  idempotencyKey: string;
  /** HTTPS page the provider returns the customer to. */
  returnUrl: string;
}

export interface CheckoutSession {
  sessionId: string;
  /** Provider-hosted payment page. */
  redirectUrl: string;
  status: PaymentStatus;
}

export interface PaymentResult {
  sessionId: string;
  status: PaymentStatus;
  amountKurus: number;
  /** Provider's payment id once paid. */
  providerPaymentId: string | null;
}

/** A verified provider notification (webhook). Unverified input never becomes one. */
export interface PaymentWebhookEvent {
  /** Provider's event id, for de-duplication. */
  eventId: string;
  sessionId: string;
  status: Exclude<PaymentStatus, 'pending'>;
  amountKurus: number;
  providerPaymentId: string | null;
}

export interface PaymentProvider {
  readonly code: string;
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  /** Rejects NOT_FOUND when the session belongs to another tenant. */
  getPayment(tenantId: string, sessionId: string): Promise<PaymentResult>;
  /**
   * Checks the signature (and freshness) of a raw webhook body and parses it.
   * Throws PaymentError('WEBHOOK_INVALID') on anything it cannot trust.
   * The freshness window does not stop replays inside it: callers MUST
   * de-duplicate on `eventId` before acting on an event.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): PaymentWebhookEvent;
}

export type PaymentErrorCode =
  'INVALID_INPUT' | 'NOT_FOUND' | 'WEBHOOK_INVALID' | 'PROVIDER_UNAVAILABLE';

/** Provider errors carry a code only; provider texts and secrets are never exposed. */
export class PaymentError extends Error {
  constructor(readonly code: PaymentErrorCode) {
    super(code);
    this.name = 'PaymentError';
  }
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/** Shared input rules, applied by every adapter before calling its provider. */
export const MAX_AMOUNT_KURUS = 100_000_000;

const isText = (v: unknown, max = 200): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export function assertCheckoutInput(input: CheckoutInput): void {
  let ok = false;
  try {
    ok = checkoutInputOk(input);
  } catch {
    ok = false;
  }
  if (!ok) throw new PaymentError('INVALID_INPUT');
}

function checkoutInputOk(input: CheckoutInput): boolean {
  return (
    isText(input.tenantId, 100) &&
    isText(input.planCode, 50) &&
    Number.isSafeInteger(input.amountKurus) &&
    input.amountKurus > 0 &&
    input.amountKurus <= MAX_AMOUNT_KURUS &&
    input.currency === 'TRY' &&
    /^[A-Za-z0-9_-]{8,100}$/.test(input.idempotencyKey) &&
    typeof input.idempotencyKey === 'string' &&
    typeof input.returnUrl === 'string' &&
    /^https:\/\/[^\s]+$/.test(input.returnUrl) &&
    isText(input.customer.email, 254) &&
    input.customer.email.includes('@') &&
    isText(input.customer.name)
  );
}
