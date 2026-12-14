import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { InjectPrisma, type TenantPrismaClient } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PlanCode } from '../plans/plans.catalog.js';
import { PlansService } from '../plans/plans.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { CreateCheckoutDto } from './billing.dto.js';
import {
  applyPaymentFailure,
  applyPaymentSuccess,
  BILLING_PERIOD_DAYS,
  createTrialState,
  priceKurusForPlan,
  scheduleCancelAtPeriodEnd,
  type SubscriptionState,
  type SubscriptionStatus,
} from './billing-cycle.engine.js';
import {
  PAYMENT_PROVIDER,
  PaymentError,
  type PaymentProvider,
} from './payment-provider.js';

const MODULE = 'billing';

function toState(row: {
  planCode: string;
  status: string;
  trialEndsAt: Date | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  failedPaymentCount: number;
  lastPaymentError: string | null;
  nextRetryAt: Date | null;
}): SubscriptionState {
  return {
    planCode: row.planCode as PlanCode,
    status: row.status as SubscriptionStatus,
    trialEndsAt: row.trialEndsAt,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    failedPaymentCount: row.failedPaymentCount,
    lastPaymentError: row.lastPaymentError,
    nextRetryAt: row.nextRetryAt,
  };
}

/**
 * SUB-03: Subscription billing cycle, idempotent hosted checkout, signed webhook
 * processing with durable `eventId` deduplication, authoritative amount reconciliation,
 * atomic conditional session transitions, and dunning state machine.
 */
@Injectable()
export class BillingService {
  /** Serializes concurrent checkout creations for the same `(tenantId, idempotencyKey)` within the instance. */
  private readonly inflightCheckouts = new Map<string, Promise<unknown>>();

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    @Optional() @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {}

  private requireProvider(): PaymentProvider {
    if (!this.provider) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_PROVIDER_DISABLED',
        message: 'Ödeme sağlayıcısı yapılandırılmamış',
      });
    }
    return this.provider;
  }

  /** Returns the tenant's subscription state + recent checkout sessions. */
  async getSubscription() {
    const tenantId = TenantContext.requireTenantId();
    const [sub, sessions] = await Promise.all([
      this.prisma.subscription.findFirst({ where: { tenantId } }),
      this.prisma.paymentCheckoutSession.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          provider: true,
          planCode: true,
          amountKurus: true,
          currency: true,
          status: true,
          providerPaymentId: true,
          createdAt: true,
          completedAt: true,
        },
      }),
    ]);

    return {
      data: {
        provider: this.provider?.code ?? 'none',
        subscription: sub
          ? {
              planCode: sub.planCode,
              status: sub.status,
              trialEndsAt: sub.trialEndsAt,
              currentPeriodStart: sub.currentPeriodStart,
              currentPeriodEnd: sub.currentPeriodEnd,
              cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
              failedPaymentCount: sub.failedPaymentCount,
              lastPaymentError: sub.lastPaymentError,
              nextRetryAt: sub.nextRetryAt,
            }
          : null,
        recentSessions: sessions,
      },
    };
  }

  /**
   * Idempotent hosted checkout creation.
   * Serializes concurrent calls on the same `(tenantId, idempotencyKey)` to avoid orphaned provider sessions,
   * and enforces DB unique `(tenant_id, idempotency_key)` across instances.
   */
  async createCheckout(user: AuthUser, dto: CreateCheckoutDto) {
    const tenantId = TenantContext.requireTenantId();
    const lockKey = `${tenantId}:${dto.idempotencyKey}`;
    const inflight = this.inflightCheckouts.get(lockKey);
    if (inflight) {
      await inflight.catch(() => undefined);
    }
    const work = this.createCheckoutInner(user, tenantId, dto);
    this.inflightCheckouts.set(lockKey, work);
    try {
      return await work;
    } finally {
      if (this.inflightCheckouts.get(lockKey) === work) {
        this.inflightCheckouts.delete(lockKey);
      }
    }
  }

  private async createCheckoutInner(user: AuthUser, tenantId: string, dto: CreateCheckoutDto) {
    const provider = this.requireProvider();
    const amountKurus = priceKurusForPlan(dto.planCode);
    if (amountKurus === null) {
      throw new BadRequestException({ code: 'INVALID_PLAN', message: 'Geçersiz ücretli paket' });
    }

    const existing = await this.prisma.paymentCheckoutSession.findFirst({
      where: { tenantId, idempotencyKey: dto.idempotencyKey },
    });
    if (existing) {
      if (existing.planCode !== dto.planCode || existing.amountKurus !== amountKurus) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Aynı idempotencyKey farklı paket veya tutarla kullanılamaz',
        });
      }
      return {
        data: {
          id: existing.id,
          provider: existing.provider,
          sessionId: existing.providerSessionId,
          redirectUrl: existing.redirectUrl,
          planCode: existing.planCode,
          amountKurus: existing.amountKurus,
          currency: existing.currency,
          status: existing.status,
        },
      };
    }

    const membership = await this.prisma.tenantMembership.findFirst({
      where: { userId: user.sub },
      select: { user: { select: { email: true, name: true } } },
    });
    const customerEmail = membership?.user.email ?? 'billing@pazarvision.local';
    const customerName = membership?.user.name?.trim() || 'Müşteri';

    let session;
    try {
      session = await provider.createCheckout({
        tenantId,
        planCode: dto.planCode,
        amountKurus,
        currency: 'TRY',
        customer: { email: customerEmail, name: customerName },
        idempotencyKey: dto.idempotencyKey,
        returnUrl: dto.returnUrl,
      });
    } catch (err) {
      if (err instanceof PaymentError) {
        if (err.code === 'INVALID_INPUT') {
          throw new BadRequestException({ code: err.code, message: 'Geçersiz ödeme isteği' });
        }
        throw new ServiceUnavailableException({
          code: err.code,
          message: 'Ödeme sağlayıcısına ulaşılamadı',
        });
      }
      throw err;
    }

    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const created = await tx.paymentCheckoutSession.create({
          data: {
            id: randomUUID(),
            tenantId,
            provider: provider.code,
            idempotencyKey: dto.idempotencyKey,
            providerSessionId: session.sessionId,
            planCode: dto.planCode,
            amountKurus,
            currency: 'TRY',
            status: session.status,
            redirectUrl: session.redirectUrl,
            createdBy: user.sub,
          },
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'PaymentCheckoutSession',
            entityId: created.id,
            after: {
              provider: created.provider,
              planCode: created.planCode,
              amountKurus: created.amountKurus,
              status: created.status,
            },
          },
          tx,
        );
        return created;
      });

      return {
        data: {
          id: saved.id,
          provider: saved.provider,
          sessionId: saved.providerSessionId,
          redirectUrl: saved.redirectUrl,
          planCode: saved.planCode,
          amountKurus: saved.amountKurus,
          currency: saved.currency,
          status: saved.status,
        },
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.prisma.paymentCheckoutSession.findFirst({
          where: { tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (raced && raced.planCode === dto.planCode && raced.amountKurus === amountKurus) {
          return {
            data: {
              id: raced.id,
              provider: raced.provider,
              sessionId: raced.providerSessionId,
              redirectUrl: raced.redirectUrl,
              planCode: raced.planCode,
              amountKurus: raced.amountKurus,
              currency: raced.currency,
              status: raced.status,
            },
          };
        }
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Aynı idempotencyKey ile çakışan ödeme isteği',
        });
      }
      throw err;
    }
  }

  /** Schedules cancellation at the end of the current billing period. */
  async cancelAtPeriodEnd() {
    const tenantId = TenantContext.requireTenantId();
    const existing = await this.prisma.subscription.findFirst({ where: { tenantId } });
    if (!existing) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Aktif abonelik bulunamadı' });
    }
    if (existing.status === 'cancelled') {
      throw new ConflictException({
        code: 'SUBSCRIPTION_ALREADY_CANCELLED',
        message: 'Abonelik zaten iptal edilmiş',
      });
    }
    if (existing.cancelAtPeriodEnd) {
      return {
        data: {
          planCode: existing.planCode,
          status: existing.status,
          currentPeriodEnd: existing.currentPeriodEnd,
          cancelAtPeriodEnd: true,
        },
      };
    }

    const next = scheduleCancelAtPeriodEnd(toState(existing));
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.subscription.update({
        where: { tenantId },
        data: { cancelAtPeriodEnd: next.cancelAtPeriodEnd },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'Subscription',
          entityId: tenantId,
          before: { cancelAtPeriodEnd: existing.cancelAtPeriodEnd },
          after: { cancelAtPeriodEnd: row.cancelAtPeriodEnd },
        },
        tx,
      );
      return row;
    });
    return {
      data: {
        planCode: updated.planCode,
        status: updated.status,
        currentPeriodEnd: updated.currentPeriodEnd,
        cancelAtPeriodEnd: updated.cancelAtPeriodEnd,
      },
    };
  }

  /**
   * Processes a signed provider webhook.
   * 1. Verifies cryptographic signature on rawBody via the active provider.
   * 2. Fast-path deduplication check on `(provider, eventId)` and terminal session state BEFORE any outbound `getPayment()` call.
   * 3. If webhook does not carry a signed amount (`amountKurus === 0`, e.g. iyzico v3), reconciles via `provider.getPayment()`.
   * 4. In a single atomic `$transaction`: inserts `payment_webhook_events` PK, transitions `payment_checkout_sessions`
   *    conditionally from `pending` (`count === 1`), updates `subscriptions` (active or dunning), and syncs `tenants.plan`
   *    via `PlansService.changePlanInTx` so zero split-brain is possible.
   */
  async handleWebhook(
    providerCode: string,
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ) {
    const provider = this.requireProvider();
    if (provider.code !== providerCode) {
      throw new BadRequestException({
        code: 'WEBHOOK_PROVIDER_MISMATCH',
        message: 'Ödeme sağlayıcısı etkin değil',
      });
    }

    let event;
    try {
      event = provider.verifyWebhook(rawBody, headers);
    } catch (err) {
      if (err instanceof PaymentError) {
        throw new BadRequestException({ code: err.code, message: 'Webhook imzası doğrulanamadı' });
      }
      throw err;
    }

    // Fast-path: check durable eventId deduplication + resolve checkout session before any outbound provider HTTP call.
    const { existingEvent, session } = await TenantContext.runAsSystem(async () => {
      const [ev, sess] = await Promise.all([
        this.prisma.paymentWebhookEventRecord.findUnique({
          where: { provider_eventId: { provider: provider.code, eventId: event.eventId } },
          select: { status: true },
        }),
        this.prisma.paymentCheckoutSession.findUnique({
          where: {
            provider_providerSessionId: {
              provider: provider.code,
              providerSessionId: event.sessionId,
            },
          },
        }),
      ]);
      return { existingEvent: ev, session: sess };
    });

    if (existingEvent) {
      return { data: { processed: false, deduplicated: true, status: existingEvent.status } };
    }
    if (!session) {
      throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Ödeme oturumu bulunamadı' });
    }
    if (session.status !== 'pending') {
      return { data: { processed: false, deduplicated: true, status: session.status } };
    }

    // Reconcile authoritative amount/status when webhook does not sign amount (e.g. iyzico v3).
    let verifiedAmountKurus = event.amountKurus;
    let verifiedStatus = event.status;
    let verifiedPaymentId = event.providerPaymentId;

    if (verifiedAmountKurus === 0) {
      try {
        const detail = await provider.getPayment(session.tenantId, event.sessionId);
        if (detail.status === 'pending') {
          return { data: { processed: false, deduplicated: false, status: 'pending' } };
        }
        verifiedAmountKurus = detail.amountKurus;
        verifiedStatus = detail.status;
        verifiedPaymentId = detail.providerPaymentId ?? verifiedPaymentId;
      } catch {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Ödeme mutabakatı doğrulanamadı',
        });
      }
    }

    if (verifiedStatus === 'succeeded' && verifiedAmountKurus !== session.amountKurus) {
      throw new BadRequestException({
        code: 'WEBHOOK_AMOUNT_MISMATCH',
        message: 'Ödeme tutarı oturum tutarıyla eşleşmiyor',
      });
    }

    const now = new Date();

    const outcome = await TenantContext.run(session.tenantId, async () => {
      return this.prisma.$transaction(async (tx) => {
        // 1. Durable deduplication: PK (provider, event_id).
        try {
          await tx.paymentWebhookEventRecord.create({
            data: {
              provider: provider.code,
              eventId: event.eventId,
              tenantId: session.tenantId,
              sessionId: event.sessionId,
              status: verifiedStatus,
              amountKurus: verifiedAmountKurus,
              processedAt: now,
            },
          });
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            return { processed: false, deduplicated: true, status: verifiedStatus };
          }
          throw err;
        }

        // 2. Atomic conditional transition: ONLY a `pending` session may transition to `succeeded` or `failed`.
        // Prevents concurrent double-renewal or repeated dunning increments from the same checkout session.
        const transitioned = await tx.paymentCheckoutSession.updateMany({
          where: { id: session.id, status: 'pending' },
          data: {
            status: verifiedStatus,
            providerPaymentId: verifiedPaymentId,
            completedAt: now,
          },
        });
        if (transitioned.count !== 1) {
          return { processed: false, deduplicated: true, status: verifiedStatus };
        }

        // OPS-04: a portal purchase never touches the plan subscription.
        if (session.modules.length > 0) {
          if (verifiedStatus === 'succeeded') {
            await this.plans.openPurchased(
              tx,
              session.modules,
              BILLING_PERIOD_DAYS,
              `odeme ${provider.code}:${event.eventId}`,
              now,
            );
          }
          return { processed: true, deduplicated: false, status: verifiedStatus };
        }

        const existingSub = await tx.subscription.findUnique({
          where: { tenantId: session.tenantId },
        });
        const currentState = existingSub ? toState(existingSub) : createTrialState(now);
        let syncedPlan: PlanCode | null = null;

        if (verifiedStatus === 'succeeded') {
          const paidPlan = session.planCode as Exclude<PlanCode, 'free'>;
          const next = applyPaymentSuccess(currentState, paidPlan, now);
          await tx.subscription.upsert({
            where: { tenantId: session.tenantId },
            create: {
              tenantId: session.tenantId,
              planCode: next.planCode,
              status: next.status,
              trialEndsAt: next.trialEndsAt,
              currentPeriodStart: next.currentPeriodStart,
              currentPeriodEnd: next.currentPeriodEnd,
              cancelAtPeriodEnd: next.cancelAtPeriodEnd,
              failedPaymentCount: next.failedPaymentCount,
              lastPaymentError: next.lastPaymentError,
              nextRetryAt: next.nextRetryAt,
            },
            update: {
              planCode: next.planCode,
              status: next.status,
              currentPeriodStart: next.currentPeriodStart,
              currentPeriodEnd: next.currentPeriodEnd,
              cancelAtPeriodEnd: next.cancelAtPeriodEnd,
              failedPaymentCount: next.failedPaymentCount,
              lastPaymentError: next.lastPaymentError,
              nextRetryAt: next.nextRetryAt,
            },
          });
          await this.plans.changePlanInTx(
            tx,
            paidPlan,
            `SUB-03 odeme onaylandi (${provider.code}:${event.eventId})`.slice(0, 200),
            'billing-webhook',
          );
          syncedPlan = paidPlan;
        } else {
          const { next, downgradeToFree } = applyPaymentFailure(
            currentState,
            now,
            'PROVIDER_PAYMENT_FAILED',
          );
          await tx.subscription.upsert({
            where: { tenantId: session.tenantId },
            create: {
              tenantId: session.tenantId,
              planCode: next.planCode,
              status: next.status,
              trialEndsAt: next.trialEndsAt,
              currentPeriodStart: next.currentPeriodStart,
              currentPeriodEnd: next.currentPeriodEnd,
              cancelAtPeriodEnd: next.cancelAtPeriodEnd,
              failedPaymentCount: next.failedPaymentCount,
              lastPaymentError: next.lastPaymentError,
              nextRetryAt: next.nextRetryAt,
            },
            update: {
              planCode: next.planCode,
              status: next.status,
              cancelAtPeriodEnd: next.cancelAtPeriodEnd,
              failedPaymentCount: next.failedPaymentCount,
              lastPaymentError: next.lastPaymentError,
              nextRetryAt: next.nextRetryAt,
            },
          });
          if (downgradeToFree) {
            await this.plans.changePlanInTx(
              tx,
              'free',
              `SUB-03 dunning iptali (${provider.code}:${event.eventId})`.slice(0, 200),
              'billing-webhook',
            );
            syncedPlan = 'free';
          }
        }

        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'Subscription',
            entityId: session.tenantId,
            actorUserId: null,
            after: {
              provider: provider.code,
              eventId: event.eventId,
              status: verifiedStatus,
              amountKurus: verifiedAmountKurus,
              planCode: syncedPlan ?? currentState.planCode,
            },
          },
          tx,
        );

        return { processed: true, deduplicated: false, status: verifiedStatus };
      });
    });

    return { data: outcome };
  }
}
