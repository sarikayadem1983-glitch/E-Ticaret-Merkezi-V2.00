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
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  CHANNEL_MODULES,
  MODULE_LABELS,
  MODULE_PRICES_KURUS,
  MODULES,
  type ModuleCode,
} from '../plans/modules.catalog.js';
import { PlansService } from '../plans/plans.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { PortalCheckoutDto } from './billing.dto.js';
import { BillingService } from './billing.service.js';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';

/** Stored in `plan_code` of a session that buys portals. */
const PORTALS_CODE = 'portals';

/**
 * OPS-04 stage 4: buying portals one by one. TEST PAYMENTS ONLY: the prices are
 * placeholders, so nothing but the mock provider (development and test) may
 * sell them. Opening happens in the signed webhook, like every payment.
 */
@Injectable()
export class PortalBillingService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    @Optional()
    @Inject(PAYMENT_PROVIDER)
    private readonly provider: PaymentProvider | null,
  ) {}

  async list() {
    const states = await this.prisma.$transaction((tx) =>
      this.plans.portalStates(tx),
    );
    return {
      data: {
        testPayments: this.provider instanceof MockPaymentProvider,
        portals: states.map((s) => ({
          ...s,
          label: MODULE_LABELS[s.module],
          priceKurus: MODULE_PRICES_KURUS[s.module],
          needsPanel: CHANNEL_MODULES.includes(s.module),
        })),
      },
    };
  }

  async checkout(user: AuthUser, dto: PortalCheckoutDto) {
    const provider = this.requireTestProvider();
    const tenantId = TenantContext.requireTenantId();
    const modules = MODULES.filter((m) => dto.modules.includes(m));
    const amountKurus = modules.reduce(
      (sum, m) => sum + MODULE_PRICES_KURUS[m],
      0,
    );

    const existing = await this.prisma.paymentCheckoutSession.findFirst({
      where: { tenantId, idempotencyKey: dto.idempotencyKey },
    });
    if (existing) return this.reuse(existing, modules, amountKurus);

    await this.assertBuyable(modules);

    const member = await this.prisma.tenantMembership.findFirst({
      where: { userId: user.sub },
      select: { user: { select: { email: true, name: true } } },
    });
    const session = await provider.createCheckout({
      tenantId,
      planCode: PORTALS_CODE,
      amountKurus,
      currency: 'TRY',
      customer: {
        email: member?.user.email ?? 'billing@pazarvision.local',
        name: member?.user.name?.trim() || 'Müşteri',
      },
      // The provider derives the session from the key: keep it apart from
      // the plan checkouts, which have their own keys.
      idempotencyKey: `p-${dto.idempotencyKey}`.slice(0, 100),
      returnUrl: dto.returnUrl,
    });

    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const created = await tx.paymentCheckoutSession.create({
          data: {
            id: randomUUID(),
            tenantId,
            provider: provider.code,
            idempotencyKey: dto.idempotencyKey,
            providerSessionId: session.sessionId,
            planCode: PORTALS_CODE,
            modules,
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
            module: 'billing',
            entityType: 'PaymentCheckoutSession',
            entityId: created.id,
            after: { provider: provider.code, modules, amountKurus },
          },
          tx,
        );
        return created;
      });
      return this.view(saved);
    } catch (err) {
      // Two identical requests at once: the loser answers with the winner's.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const raced = await this.prisma.paymentCheckoutSession.findFirst({
          where: { tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (raced) return this.reuse(raced, modules, amountKurus);
      }
      throw err;
    }
  }

  /** The "customer paid" step of the mock provider, through the real webhook. */
  async completeTestPayment(sessionId: string) {
    const provider = this.requireTestProvider();
    const tenantId = TenantContext.requireTenantId();
    const session = await this.prisma.paymentCheckoutSession.findFirst({
      where: { tenantId, providerSessionId: sessionId, provider: 'mock' },
    });
    const missing = () =>
      new NotFoundException({
        code: 'SESSION_NOT_FOUND',
        message: 'Test ödemesi bulunamadı; yeniden başlatın',
      });
    if (!session || session.modules.length === 0) throw missing();
    let signed;
    try {
      signed = provider.complete(sessionId, 'succeeded');
    } catch {
      // The mock keeps sessions in memory; a restart forgets them.
      throw missing();
    }
    await this.billing.handleWebhook('mock', signed.body, signed.headers);
    return this.list();
  }

  private requireTestProvider(): MockPaymentProvider {
    if (!(this.provider instanceof MockPaymentProvider)) {
      throw new ServiceUnavailableException({
        code: 'PORTAL_SALES_CLOSED',
        message: 'Portal satışı henüz açık değil (yalnız test ödemesi var)',
      });
    }
    return this.provider;
  }

  private async assertBuyable(modules: ModuleCode[]): Promise<void> {
    const states = await this.prisma.$transaction((tx) =>
      this.plans.portalStates(tx),
    );
    const state = (m: ModuleCode) => states.find((s) => s.module === m)!;
    const blocked = modules.filter((m) => state(m).blocked !== null);
    if (blocked.length > 0) {
      throw new ConflictException({
        code: 'PORTAL_NOT_FOR_SALE',
        message: `Satın alınamaz (zaten açık ya da yönetici kapatmış): ${blocked
          .map((m) => MODULE_LABELS[m])
          .join(', ')}`,
      });
    }
    const hasPanel = state('panel').open || modules.includes('panel');
    if (!hasPanel && modules.some((m) => CHANNEL_MODULES.includes(m))) {
      throw new BadRequestException({
        code: 'PANEL_REQUIRED',
        message: 'Pazaryeri portalı için Panel portalı da gerekli',
      });
    }
  }

  private reuse(
    row: Parameters<PortalBillingService['view']>[0],
    modules: ModuleCode[],
    amountKurus: number,
  ) {
    if (
      row.amountKurus !== amountKurus ||
      row.modules.join() !== modules.join()
    ) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Aynı idempotencyKey farklı seçimle kullanılamaz',
      });
    }
    return this.view(row);
  }

  private view(row: {
    providerSessionId: string;
    modules: string[];
    amountKurus: number;
    status: string;
  }) {
    return {
      data: {
        sessionId: row.providerSessionId,
        modules: row.modules,
        amountKurus: row.amountKurus,
        status: row.status,
      },
    };
  }
}
