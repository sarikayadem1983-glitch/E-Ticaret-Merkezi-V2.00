import { buildXlsxBuffer } from '../reports/report-export.engine.js';
import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CREDENTIAL_CIPHER } from '../channels/channels.service.js';
import {
  type CredentialCipher,
  type EncryptedCredentials,
  maskSecret,
} from '../channels/credential-cipher.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CustomersService } from '../customers/customers.service.js';
import type { CustomerPii } from '../customers/customer-pii.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { OrdersService } from '../orders/orders.service.js';
import { limitReached, PlanLimitsService } from '../plan-limits/plan-limits.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type { ListOrdersQuery } from '../orders/orders.dto.js';
import type {
  CancelEInvoiceDto,
  CreateCreditNoteDto,
  ResolveCancelDto,
  CreateEInvoiceAccountDto,
  CreateEInvoiceDto,
  ListEInvoicesQuery,
  ResolveEInvoiceDto,
  UpdateEInvoiceAccountDto,
} from './e-invoice.dto.js';
import {
  buildCreditNoteLines,
  checkCancelEligibility,
  CreditNoteRuleError,
} from './engine/cancel-rules.js';
import {
  computeInvoiceLines,
  type InvoiceLine,
  type Party,
  validateInvoice,
} from './engine/invoice-calc.js';
import {
  beginIssue,
  failIssue,
  IssuanceRuleError,
  recoverInterrupted,
  type IssuableInvoice,
  type IssueInfo,
  type IssueState,
  resolveIssue,
  succeedIssue,
} from './engine/issuance-state.js';
import {
  type EInvoiceProvider,
  ProviderError,
  type ProviderCredentials,
} from './providers/e-invoice-provider.js';

export const MANAGE = 'einvoice:manage';
export const E_INVOICE_PROVIDERS = Symbol('E_INVOICE_PROVIDERS');
export type ProviderRegistry = ReadonlyMap<string, EInvoiceProvider>;

const MODULE = 'e-invoice';
/** A `sending` row older than this is treated as interrupted (outcome unknown). */
const STUCK_AFTER_MS = 10 * 60_000;
const D = (v: string) => new Prisma.Decimal(v);

/** FKC-05: quota month of a live attempt: calendar month in Europe/Istanbul (YYYY-MM). */
export function quotaPeriod(at: Date): string {
  return at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
}

const notFound = (what = 'Fatura') =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} bulunamadı` });
const invalid = (code: string, message: string, details?: unknown) =>
  new UnprocessableEntityException({ code, message, ...(details ? { details } : {}) });

const invoiceHeld = () =>
  new ConflictException({
    code: 'ORDER_INVOICE_HELD',
    message: 'Bu siparişin faturası kural tarafından durduruldu; önce Siparişler listesinden durdurmayı kaldırın',
  });

const ACCOUNT_FIELDS = {
  id: true,
  tenantId: true,
  companyId: true,
  provider: true,
  mode: true,
  isActive: true,
  credentialsHint: true,
  prefixEarsiv: true,
  prefixEfatura: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.EInvoiceAccountSelect;
type AccountRow = Prisma.EInvoiceAccountGetPayload<{ select: typeof ACCOUNT_FIELDS }>;

const accountView = (r: AccountRow) => ({
  id: r.id,
  companyId: r.companyId,
  provider: r.provider,
  mode: r.mode,
  isActive: r.isActive,
  credentials: r.credentialsHint as Record<string, string>,
  prefixEarsiv: r.prefixEarsiv,
  prefixEfatura: r.prefixEfatura,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

type InvoiceRow = Prisma.EInvoiceGetPayload<object>;

const money = (v: Prisma.Decimal) => v.toFixed(2);
/** Per-feature live switches (default off). `EINVOICE_LIVE_CALLS` alone does not enable them. */
const liveFlag = (name: 'EINVOICE_LIVE_CANCEL' | 'EINVOICE_LIVE_CREDIT_NOTE') => process.env[name] === 'true';
/** Longer than an in-flight /cancel can last (integrator login + cancel, 30 s timeout each). */
const CANCEL_CLAIM_GRACE_MS = 120_000;
/** Internal: rolls back cancelSent's final transaction when local state changed meanwhile. */
class CancelStateChanged extends Error {}

const invoiceView = (r: InvoiceRow) => ({
  id: r.id,
  companyId: r.companyId,
  accountId: r.accountId,
  orderId: r.orderId,
  ettn: r.ettn,
  profile: r.profile,
  invoiceType: r.invoiceType,
  creditNoteOfId: r.creditNoteOfId,
  kind: r.kind,
  status: r.status,
  issueState: r.issueState,
  issueAttempts: r.issueAttempts,
  issueError: r.issueError,
  issueMode: r.issueMode,
  providerInvoiceId: r.providerInvoiceId,
  currency: r.currency,
  totals: {
    net: money(r.netTotal),
    vat: money(r.vatTotal),
    gross: money(r.grossTotal),
    discount: money(r.discountTotal),
  },
  lines: r.lines as unknown as InvoiceLine[],
  note: r.note,
  sentAt: r.sentAt,
  cancelledAt: r.cancelledAt,
  cancelReason: r.cancelReason,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const issueInfo = (r: InvoiceRow): IssueInfo | null =>
  r.issueState
    ? {
        state: r.issueState as IssueState,
        attempts: r.issueAttempts,
        startedAt: r.issueStartedAt?.toISOString(),
      }
    : null;

const issuable = (r: InvoiceRow): IssuableInvoice => ({
  status: r.status === 'sent' ? 'sent' : 'draft',
  issue: issueInfo(r),
  cancelledAt: r.cancelledAt?.toISOString() ?? null,
});

/** Buyer party for the invoice from decrypted customer data (never logged or stored). */
export function buyerParty(pii: CustomerPii): Party {
  const inv = pii.invoice;
  const ship = pii.shipping;
  const person = [pii.firstName, pii.lastName].filter(Boolean).join(' ');
  return {
    name: inv?.company || inv?.fullName || person || ship?.fullName || '',
    taxId: inv?.taxNumber ?? '',
    taxOffice: inv?.taxOffice ?? '',
    address: inv?.address || ship?.address || '',
    district: inv?.district || ship?.district || '',
    city: inv?.city || ship?.city || '',
    email: pii.email ?? '',
    phone: pii.phone || inv?.phone || ship?.phone || '',
  };
}

/**
 * e-Invoices (EFT-01/02). Only members with `einvoice:manage` (Owner, Admin) manage
 * integrator accounts and issue invoices. Integrator credentials are envelope-encrypted
 * (channel KEKs), write-only and masked in every response. Double invoices are blocked
 * in the database: one not-cancelled invoice per order (partial unique) and sending starts
 * with one conditional UPDATE, so two concurrent requests cannot both send.
 * No real invoice is sent unless the account is `live` and EINVOICE_LIVE_CALLS=true.
 */
/** Rows in one accounting export. */
const MAX_EXPORT = 10_000;

@Injectable()
export class EInvoiceService {
  private readonly logger = new Logger(EInvoiceService.name);

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly orders: OrdersService,
    private readonly customers: CustomersService,
    private readonly limits: PlanLimitsService,
    @Inject(CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher | null,
    @Inject(E_INVOICE_PROVIDERS) private readonly providers: ProviderRegistry,
  ) {}

  // ---- access ----------------------------------------------------------------------

  private async assertManager(user: AuthUser) {
    if (!(await this.access.hasTenantPermission(user.sub, MANAGE))) {
      throw new ForbiddenException('Yetki yok');
    }
  }

  private async assertCompany(user: AuthUser, companyId: string) {
    await this.assertManager(user);
    const [company] = await this.companies.activeByIds([companyId]);
    if (!company) throw notFound('Firma');
  }

  private requireCipher(): CredentialCipher {
    if (!this.cipher) {
      throw new ServiceUnavailableException({
        code: 'CHANNEL_CRYPTO_UNAVAILABLE',
        message: 'Kimlik bilgisi şifrelemesi yapılandırılmamış',
      });
    }
    return this.cipher;
  }

  private provider(code: string): EInvoiceProvider {
    const p = this.providers.get(code);
    if (!p) throw invalid('EINVOICE_PROVIDER_UNAVAILABLE', 'Entegratör kullanılamıyor');
    return p;
  }

  private identity(tenantId: string, accountId: string, provider: string) {
    return { tenantId, accountId, channel: `einvoice:${provider}` };
  }

  private encrypt(tenantId: string, accountId: string, provider: string, email: string, password: string) {
    const values = { email: email.trim(), password };
    const encrypted = this.requireCipher().encrypt(this.identity(tenantId, accountId, provider), values);
    return { encrypted, hint: { email: maskSecret(values.email), password: '••••' } };
  }

  private static encryptedData(e: EncryptedCredentials) {
    return {
      credentialsCiphertext: new Uint8Array(e.ciphertext),
      credentialsIv: new Uint8Array(e.iv),
      credentialsTag: new Uint8Array(e.tag),
      wrappedDek: new Uint8Array(e.wrappedDek),
      dekIv: new Uint8Array(e.dekIv),
      dekTag: new Uint8Array(e.dekTag),
      kekId: e.kekId,
    };
  }

  /** Decrypted credentials for one active account. Never return or log the result. */
  private async credentialsFor(accountId: string): Promise<{ creds: ProviderCredentials; provider: string }> {
    const row = await this.prisma.eInvoiceAccount.findFirst({
      where: { id: accountId, deletedAt: null, isActive: true },
    });
    if (!row) throw invalid('EINVOICE_ACCOUNT_INACTIVE', 'Entegratör hesabı etkin değil');
    const values = this.requireCipher().decrypt(this.identity(row.tenantId, row.id, row.provider), {
      ciphertext: Buffer.from(row.credentialsCiphertext),
      iv: Buffer.from(row.credentialsIv),
      tag: Buffer.from(row.credentialsTag),
      wrappedDek: Buffer.from(row.wrappedDek),
      dekIv: Buffer.from(row.dekIv),
      dekTag: Buffer.from(row.dekTag),
      kekId: row.kekId,
    });
    return {
      provider: row.provider,
      creds: {
        email: values.email ?? '',
        password: values.password ?? '',
        mode: row.mode === 'live' ? 'live' : 'test',
        prefixEarsiv: row.prefixEarsiv ?? undefined,
        prefixEfatura: row.prefixEfatura ?? undefined,
      },
    };
  }

  /** Current tenant: accounts still not under the active KEK (R-30 verification). */
  pendingRewrap(): Promise<number> {
    const kekId = { not: this.requireCipher().activeKekId };
    return this.prisma.eInvoiceAccount.count({ where: { kekId, deletedAt: null } });
  }

  /**
   * Key rotation for the current tenant: re-wraps the data keys of integrator
   * accounts under the active KEK (ciphertext unchanged). Counts only.
   */
  async rewrapAll(): Promise<{ rewrapped: number; failed: number }> {
    const cipher = this.requireCipher();
    let rewrapped = 0;
    let failed = 0;
    // A few accounts per company: one read is enough.
    const rows = await this.prisma.eInvoiceAccount.findMany({
      where: { kekId: { not: cipher.activeKekId }, deletedAt: null },
    });
    for (const row of rows) {
      try {
        const w = cipher.rewrap(this.identity(row.tenantId, row.id, row.provider), {
          ciphertext: Buffer.from(row.credentialsCiphertext),
          iv: Buffer.from(row.credentialsIv),
          tag: Buffer.from(row.credentialsTag),
          wrappedDek: Buffer.from(row.wrappedDek),
          dekIv: Buffer.from(row.dekIv),
          dekTag: Buffer.from(row.dekTag),
          kekId: row.kekId,
        });
        // Only if nobody replaced the credentials meanwhile; a later run retries.
        const { count } = await this.prisma.eInvoiceAccount.updateMany({
          where: { id: row.id, kekId: row.kekId, updatedAt: row.updatedAt },
          data: {
            wrappedDek: new Uint8Array(w.wrappedDek),
            dekIv: new Uint8Array(w.dekIv),
            dekTag: new Uint8Array(w.dekTag),
            kekId: w.kekId,
          },
        });
        if (count === 1) rewrapped++;
      } catch {
        failed++;
        this.logger.error(`Entegratör hesabı anahtarı yenilenemedi: ${row.id}`);
      }
    }
    return { rewrapped, failed };
  }

  // ---- accounts (EFT-01) -------------------------------------------------------------

  async listAccounts(user: AuthUser, companyId: string) {
    await this.assertCompany(user, companyId);
    const rows = await this.prisma.eInvoiceAccount.findMany({
      where: { companyId, deletedAt: null },
      select: ACCOUNT_FIELDS,
      orderBy: { createdAt: 'asc' },
    });
    return { data: rows.map(accountView) };
  }

  async createAccount(user: AuthUser, companyId: string, dto: CreateEInvoiceAccountDto) {
    await this.assertCompany(user, companyId);
    this.provider(dto.provider);
    const tenantId = TenantContext.requireTenantId();
    const id = randomUUID();
    const { encrypted, hint } = this.encrypt(tenantId, id, dto.provider, dto.email, dto.password);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.eInvoiceAccount.create({
          data: {
            id,
            tenantId,
            companyId,
            provider: dto.provider,
            mode: dto.mode,
            ...EInvoiceService.encryptedData(encrypted),
            credentialsHint: hint,
            prefixEarsiv: dto.prefixEarsiv ?? null,
            prefixEfatura: dto.prefixEfatura ?? null,
          },
          select: ACCOUNT_FIELDS,
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'EInvoiceAccount',
            entityId: id,
            after: { companyId, provider: dto.provider, mode: dto.mode, credentialsChanged: true },
          },
          tx,
        );
        return created;
      });
      return { data: accountView(row) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'EINVOICE_ACCOUNT_EXISTS',
          message: 'Bu firmada bu entegratör için bir hesap zaten var',
        });
      }
      throw error;
    }
  }

  async updateAccount(user: AuthUser, companyId: string, id: string, dto: UpdateEInvoiceAccountDto) {
    await this.assertCompany(user, companyId);
    const current = await this.prisma.eInvoiceAccount.findFirst({
      where: { id, companyId, deletedAt: null },
      select: ACCOUNT_FIELDS,
    });
    if (!current) throw notFound('Entegratör hesabı');
    if (dto.isActive === false && current.isActive) await this.assertAccountIdle(id);
    if ((dto.email === undefined) !== (dto.password === undefined)) {
      throw invalid('VALIDATION_ERROR', 'E-posta ve parola birlikte değiştirilir');
    }
    const secret =
      dto.email !== undefined && dto.password !== undefined
        ? this.encrypt(current.tenantId, id, current.provider, dto.email, dto.password)
        : undefined;
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoiceAccount.updateMany({
        where: { id, companyId, deletedAt: null },
        data: {
          mode: dto.mode,
          isActive: dto.isActive,
          prefixEarsiv: dto.prefixEarsiv,
          prefixEfatura: dto.prefixEfatura,
          ...(secret ? { ...EInvoiceService.encryptedData(secret.encrypted), credentialsHint: secret.hint } : {}),
        },
      });
      if (count !== 1) throw notFound('Entegratör hesabı');
      const updated = await tx.eInvoiceAccount.findFirstOrThrow({ where: { id }, select: ACCOUNT_FIELDS });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoiceAccount',
          entityId: id,
          before: { mode: current.mode, isActive: current.isActive },
          after: { mode: updated.mode, isActive: updated.isActive, ...(secret ? { credentialsChanged: true } : {}) },
        },
        tx,
      );
      return updated;
    });
    return { data: accountView(row) };
  }

  async removeAccount(user: AuthUser, companyId: string, id: string) {
    await this.assertCompany(user, companyId);
    await this.assertAccountIdle(id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoiceAccount.updateMany({
        where: { id, companyId, deletedAt: null },
        data: { deletedAt: new Date(), isActive: false },
      });
      if (count !== 1) throw notFound('Entegratör hesabı');
      await this.audit.record(
        { action: 'DELETE', module: MODULE, entityType: 'EInvoiceAccount', entityId: id, before: { companyId } },
        tx,
      );
    });
  }

  /** Login check against the integrator (test host unless live mode + EINVOICE_LIVE_CALLS). */
  async testConnection(user: AuthUser, companyId: string, id: string) {
    await this.assertCompany(user, companyId);
    const owned = await this.prisma.eInvoiceAccount.findFirst({ where: { id, companyId, deletedAt: null }, select: { id: true } });
    if (!owned) throw notFound('Entegratör hesabı');
    const { creds, provider } = await this.credentialsFor(id);
    try {
      return { data: await this.provider(provider).checkConnection(creds) };
    } catch (err) {
      throw invalid('EINVOICE_CONNECTION_FAILED', err instanceof ProviderError ? err.message : 'Bağlantı kurulamadı');
    }
  }

  // ---- invoices (EFT-02) -------------------------------------------------------------

  async list(user: AuthUser, companyId: string, q: ListEInvoicesQuery) {
    await this.assertCompany(user, companyId);
    const where: Prisma.EInvoiceWhereInput = {
      companyId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.issue_state ? { issueState: q.issue_state === 'none' ? null : q.issue_state } : {}),
      ...(q.mode ? { issueMode: q.mode } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.eInvoice.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.per_page,
        take: q.per_page,
      }),
      this.prisma.eInvoice.count({ where }),
    ]);
    return { data: rows.map(invoiceView), meta: { page: q.page, per_page: q.per_page, total } };
  }

  /**
   * EFT-05: sent and cancelled invoices of one Istanbul month, by send date. Amounts
   * and identifiers only; buyer data stays out of the file.
   */
  async exportMonth(user: AuthUser, companyId: string, month: string) {
    await this.assertCompany(user, companyId);
    const [year, m] = month.split('-').map(Number);
    const start = (y: number, mm: number) =>
      new Date(`${y}-${String(mm).padStart(2, '0')}-01T00:00:00+03:00`);
    const rows = await this.prisma.eInvoice.findMany({
      where: {
        companyId,
        status: { in: ['sent', 'cancelled'] },
        sentAt: {
          gte: start(year, m),
          lt: m === 12 ? start(year + 1, 1) : start(year, m + 1),
        },
      },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      take: MAX_EXPORT + 1,
    });
    if (rows.length > MAX_EXPORT) {
      throw new UnprocessableEntityException({
        code: 'REPORT_TOO_LARGE',
        message: `Ayda ${MAX_EXPORT}'den fazla fatura var`,
      });
    }
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
    return buildXlsxBuffer({
      title: 'Fatura dökümü',
      subtitle: month,
      headers: [
        'Tarih', 'Tür', 'Senaryo', 'ETTN', 'Belge no', 'Sipariş', 'Durum', 'Mod',
        'Para birimi', 'Matrah', 'KDV', 'Toplam', 'İskonto',
      ],
      rows: rows.map((r) => [
        day.format(r.sentAt!),
        r.invoiceType,
        r.profile,
        r.ettn,
        r.providerInvoiceId ?? '',
        r.orderId,
        r.status === 'sent' ? 'Gönderildi' : 'İptal',
        r.issueMode ?? '',
        r.currency,
        r.netTotal.toNumber(),
        r.vatTotal.toNumber(),
        r.grossTotal.toNumber(),
        r.discountTotal.toNumber(),
      ]),
    });
  }

  /**
   * FKC-02: the company's orders without a not-cancelled invoice. Orders stay behind
   * OrdersService (module boundary); this module only supplies the invoiced order ids.
   */
  async pendingOrders(user: AuthUser, companyId: string, q: ListOrdersQuery) {
    await this.assertCompany(user, companyId);
    const invoiced = await this.prisma.eInvoice.findMany({
      where: { companyId, status: { not: 'cancelled' } },
      select: { orderId: true },
    });
    return this.orders.list(
      user,
      { ...q, company_id: companyId, customer_id: undefined },
      { ids: invoiced.map((r) => r.orderId), statuses: ['cancelled', 'unsupplied'] },
    );
  }

  /**
   * FKC-02: cancels a draft that holds no send in progress or unresolved (frees the order
   * for a new draft). One conditional UPDATE; sending/unknown/sent → 409.
   */
  async cancelDraft(user: AuthUser, id: string) {
    await this.assertManager(user);
    const row = await this.recoverIfStuck(await this.load(id));
    const saved = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoice.updateMany({
        where: {
          id,
          status: 'draft',
          cancelledAt: null,
          OR: [{ issueState: null }, { issueState: { in: ['failed', 'test'] } }],
        },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'EINVOICE_STATE',
          message: 'Yalnızca gönderilmemiş taslak iptal edilebilir',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoice',
          entityId: id,
          before: { status: row.status, issueState: row.issueState },
          after: { status: 'cancelled' },
        },
        tx,
      );
      return tx.eInvoice.findFirstOrThrow({ where: { id } });
    });
    return { data: invoiceView(saved) };
  }

  private async load(id: string): Promise<InvoiceRow> {
    const row = await this.prisma.eInvoice.findFirst({ where: { id } });
    if (!row) throw notFound();
    const [company] = await this.companies.activeByIds([row.companyId]);
    if (!company) throw notFound();
    return row;
  }

  async get(user: AuthUser, id: string) {
    await this.assertManager(user);
    return { data: invoiceView(await this.load(id)) };
  }

  /**
   * Permanent HTTPS PDF link of the order's sent sales invoice, fetched live from
   * the integrator (read-only). Nothing is stored or logged.
   */
  async pdfLinkForOrder(user: AuthUser, orderId: string) {
    await this.assertManager(user);
    const row = await this.prisma.eInvoice.findFirst({
      where: { orderId, invoiceType: 'SATIS', status: 'sent' },
      orderBy: { sentAt: 'desc' },
    });
    if (!row) {
      throw new ConflictException({
        code: 'EINVOICE_NOT_SENT',
        message: 'Bu sipariş için kesilmiş fatura yok',
      });
    }
    const [company] = await this.companies.activeByIds([row.companyId]);
    if (!company) throw notFound();
    if (row.kind !== 'efatura' && row.kind !== 'earsiv') {
      throw invalid(
        'EINVOICE_KIND_UNKNOWN',
        'Fatura türü bilinmediği için indirme bağlantısı alınamadı; entegratör portalından indirin',
      );
    }
    const c = await this.credentialsFor(row.accountId);
    const provider = this.provider(c.provider);
    let url: string;
    try {
      url = await provider.permanentUrl(c.creds, row.kind, row.ettn);
    } catch (err) {
      // Class name and order id only: the provider message may carry account data.
      this.logger.warn(
        `invoice pdf link failed order=${orderId} error=${err instanceof Error ? err.constructor.name : 'unknown'}`,
      );
      throw new ServiceUnavailableException({
        code: 'EINVOICE_LINK_FAILED',
        message: 'Entegratörden fatura bağlantısı alınamadı; biraz sonra tekrar deneyin',
      });
    }
    return { data: { url } };
  }

  /**
   * Rule engine: whether a sales invoice of the order is out, on its way or of unknown outcome.
   * Such an order cannot be held any more. Call it while holding the order's row lock.
   */
  async hasOutgoingSalesInvoice(orderId: string, tx: PrismaTx): Promise<boolean> {
    const row = await tx.eInvoice.findFirst({
      where: {
        orderId,
        invoiceType: { not: 'IADE' },
        status: { not: 'cancelled' },
        OR: [{ status: 'sent' }, { issueState: { in: ['sending', 'unknown'] } }],
      },
      select: { id: true },
    });
    return row !== null;
  }

  /** Draft from an order: amounts from the engine; one not-cancelled invoice per order. */
  async createDraft(user: AuthUser, dto: CreateEInvoiceDto) {
    await this.assertManager(user);
    const { data: order } = await this.orders.get(user, dto.orderId);
    const account = await this.prisma.eInvoiceAccount.findFirst({
      where: { companyId: order.companyId, deletedAt: null, isActive: true },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!account) throw invalid('EINVOICE_ACCOUNT_MISSING', 'Firmanın etkin entegratör hesabı yok');
    if (order.currency !== 'TRY') throw invalid('EINVOICE_CURRENCY', 'Yalnızca TRY siparişler faturalanabilir');
    if (['cancelled', 'unsupplied'].includes(order.status)) {
      throw invalid('EINVOICE_ORDER_STATE', 'İptal edilmiş sipariş faturalanamaz');
    }
    // No draft either: a leftover draft would block a new one after the hold is released.
    if (order.invoiceHoldAt) throw invoiceHeld();

    const calc = computeInvoiceLines({
      lines: order.items.map((i) => ({
        name: i.name,
        sku: i.sku,
        quantity: i.quantity,
        unitPriceGross: i.unitPrice,
        vatRate: i.vatRate ?? undefined,
      })),
      shippingGross: order.shippingTotal,
      discountGross: order.discountTotal,
    });
    if (calc.error) throw invalid('EINVOICE_NO_LINES', calc.error);
    const marketplace = order.channel === 'manual' ? 'Manuel' : order.channel;
    const note = dto.note ?? (order.externalOrderNo ? `${marketplace} Sipariş No: ${order.externalOrderNo}` : null);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.eInvoice.create({
          data: {
            tenantId: TenantContext.requireTenantId(),
            companyId: order.companyId,
            accountId: account.id,
            orderId: order.id,
            ettn: randomUUID(),
            profile: dto.profile ?? 'EARSIVFATURA',
            netTotal: D(calc.totals.net),
            vatTotal: D(calc.totals.vat),
            grossTotal: D(calc.totals.gross),
            discountTotal: D(calc.totals.discount),
            lines: calc.lines as unknown as Prisma.InputJsonValue,
            note,
            createdBy: user.sub,
          },
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'EInvoice',
            entityId: created.id,
            after: { orderId: order.id, gross: calc.totals.gross },
          },
          tx,
        );
        return created;
      });
      return { data: invoiceView(row) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'EINVOICE_EXISTS',
          message: 'Bu sipariş için iptal edilmemiş bir fatura zaten var',
        });
      }
      throw error;
    }
  }

  /**
   * Sends the invoice to the integrator. The transition to `sending` is one conditional
   * UPDATE (draft, state NULL/failed/test): of two concurrent calls only one wins (409).
   * Outcome: provider success → sent (live) / test; definite rejection → failed;
   * anything ambiguous → unknown, blocked until the user resolves it.
   */
  async issue(user: AuthUser, id: string) {
    await this.assertManager(user);
    const row = await this.recoverIfStuck(await this.load(id));
    // One read decides the credit-note gate and the quota; a later mode change is refused before sending.
    const account = await this.prisma.eInvoiceAccount.findFirst({ where: { id: row.accountId }, select: { mode: true } });
    if (row.invoiceType === 'IADE' && !liveFlag('EINVOICE_LIVE_CREDIT_NOTE')) {
      if (account?.mode === 'live') {
        // No reference to the original invoice in the payload yet, and the accounting rule is unconfirmed.
        throw invalid(
          'EINVOICE_CREDIT_NOTE_LIVE_DISABLED',
          'İade faturası canlı hesapta henüz kesilemez (orijinal fatura referansı ve muhasebe teyidi bekleniyor)',
        );
      }
    }

    // Buyer and seller data and validation before anything is locked or sent.
    const { data: order } = await this.orders.get(user, row.orderId);
    if (!order.customerId) throw invalid('EINVOICE_NO_CUSTOMER', 'Siparişin alıcı bilgisi yok');
    const { data: customer } = await this.customers.get(user, order.customerId, true);
    const pii = 'pii' in customer ? (customer.pii as CustomerPii | null) : null;
    if (!pii) throw invalid('EINVOICE_NO_CUSTOMER', 'Alıcı bilgisi silinmiş veya okunamıyor');
    const buyer = buyerParty(pii);
    const taxIdAssumed = !buyer.taxId?.replace(/\D/g, '');
    if (taxIdAssumed) {
      // The placeholder TCKN is only valid for an individual buyer on an e-Arşiv invoice.
      if (pii.invoice?.company || row.profile !== 'EARSIVFATURA') {
        throw invalid('EINVOICE_INVALID', 'Alıcının vergi/TC kimlik numarası eksik');
      }
      buyer.taxId = '11111111111';
    }
    const { data: company } = await this.companies.get(user, row.companyId);
    const seller: Party = {
      name: company.legalName,
      taxId: company.taxNumber,
      taxOffice: company.taxOffice,
      address: company.addressLine,
      district: company.district,
      city: company.city,
      phone: company.phone ?? '',
      email: company.email ?? '',
    };
    const lines = row.lines as unknown as InvoiceLine[];
    const check = validateInvoice(
      { customer: { ...buyer, taxIdAssumed }, lines, totals: { gross: money(row.grossTotal) } },
      seller,
    );
    if (!check.canXml) throw invalid('EINVOICE_INVALID', 'Fatura bilgileri eksik', check.errors);

    try {
      beginIssue(issuable(row));
    } catch (err) {
      if (err instanceof IssuanceRuleError) throw new ConflictException({ code: 'EINVOICE_STATE', message: err.message });
      throw err;
    }
    const startedAt = new Date();
    // FKC-05: a live attempt holds one unit of the month's quota from here on; test sends hold none.
    const period = account?.mode === 'live' ? quotaPeriod(startedAt) : null;
    await this.prisma.$transaction(async (tx) => {
      if (
        row.invoiceType !== 'IADE' &&
        !(await this.orders.lockUnheldForInvoice(row.orderId, tx))
      ) {
        throw invoiceHeld();
      }
      const { count } = await tx.eInvoice.updateMany({
        where: {
          id,
          status: 'draft',
          cancelledAt: null,
          OR: [{ issueState: null }, { issueState: { in: ['failed', 'test'] } }],
        },
        data: {
          issueState: 'sending',
          issueAttempts: { increment: 1 },
          issueStartedAt: startedAt,
          issueError: null,
          quotaPeriod: period,
          // Mode of this attempt: an unknown outcome is judged by it, not by the account's later mode.
          issueMode: period ? 'live' : 'test',
        },
      });
      if (count !== 1) {
        throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Bu fatura şu anda gönderiliyor veya zaten kesilmiş' });
      }
      // Refused → the whole transaction rolls back and the invoice stays a draft.
      if (period) await this.reserveQuota(tx, period);
    });
    const sending: IssueInfo = { state: 'sending', attempts: row.issueAttempts + 1, startedAt: startedAt.toISOString() };

    let creds: ProviderCredentials;
    let provider: EInvoiceProvider;
    try {
      const c = await this.credentialsFor(row.accountId);
      creds = c.creds;
      provider = this.provider(c.provider);
    } catch (err) {
      await this.finish(id, failIssue(sending, { message: 'Entegratör hesabı kullanılamıyor', phase: 'prepare' }), period);
      throw err;
    }
    // The quota and the credit-note gate were decided from an earlier read. If the account mode changed
    // in between, a live invoice could go out unchecked, so nothing is sent and any held unit is returned.
    if ((creds.mode === 'live') !== (period !== null)) {
      const message = 'Entegratör hesabının modu gönderim sırasında değişti; fatura gönderilmedi, yeniden deneyin';
      await this.finish(id, failIssue(sending, { message, phase: 'prepare' }), period);
      throw new ConflictException({ code: 'EINVOICE_ACCOUNT_MODE_CHANGED', message });
    }

    try {
      const result = await provider.issue(creds, {
        localReference: row.id,
        uuid: row.ettn,
        date: startedAt.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }),
        profile: row.profile === 'TICARIFATURA' ? 'TICARIFATURA' : 'EARSIVFATURA',
        invoiceType: row.invoiceType === 'IADE' ? 'IADE' : 'SATIS',
        customer: buyer,
        lines,
        note: row.note ?? undefined,
        orderNumber: order.externalOrderNo ?? undefined,
        marketplace: order.channel,
        marketplaceName: order.channel,
      });
      const done = succeedIssue(sending, result.mode);
      const saved = await this.finish(id, done, period, {
        kind: result.kind,
        providerInvoiceId: result.providerInvoiceId || null,
        issueMode: result.mode,
        ...(done.state === 'sent' ? { status: 'sent', sentAt: new Date() } : {}),
      });
      return { data: invoiceView(saved) };
    } catch (err) {
      const pe: ProviderError =
        err instanceof ProviderError ? err : new ProviderError(err instanceof Error ? err.message : 'Bilinmeyen hata');
      const failed = failIssue(sending, pe);
      await this.finish(id, failed, period);
      this.logger.warn(`e-fatura gönderimi ${failed.state}: ${id}`);
      throw new UnprocessableEntityException({
        code: failed.state === 'unknown' ? 'EINVOICE_OUTCOME_UNKNOWN' : 'EINVOICE_REJECTED',
        message:
          failed.state === 'unknown'
            ? 'Gönderim sonucu belirsiz. Entegratör portalında kontrol edip sonucu işaretleyin.'
            : pe.message,
      });
    }
  }

  /**
   * A `sending` row older than 10 minutes (crash or lost write) becomes `unknown`, so the
   * user can resolve it after checking the integrator portal. Never resent automatically.
   */
  private async recoverIfStuck(row: InvoiceRow): Promise<InvoiceRow> {
    const recovered = recoverInterrupted(issueInfo(row), new Date(), STUCK_AFTER_MS);
    if (!recovered) return row;
    const { count } = await this.prisma.eInvoice.updateMany({
      where: {
        id: row.id,
        issueState: 'sending',
        // Threshold, not equality: DB timestamps carry microseconds, JS Dates do not.
        OR: [{ issueStartedAt: null }, { issueStartedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) } }],
      },
      data: { issueState: 'unknown', issueError: recovered.error ?? null, issueFinishedAt: new Date() },
    });
    if (count === 1) {
      await this.audit.record({
        action: 'UPDATE',
        module: MODULE,
        entityType: 'EInvoice',
        entityId: row.id,
        before: { issueState: 'sending' },
        after: { issueState: 'unknown', recoveredBy: 'system' },
      });
    }
    return this.prisma.eInvoice.findFirstOrThrow({ where: { id: row.id } });
  }

  /** Blocks removing/deactivating an account while it has unfinished invoices. */
  private async assertAccountIdle(accountId: string) {
    const open = await this.prisma.eInvoice.count({
      where: { accountId, status: 'draft', cancelledAt: null },
    });
    if (open > 0) {
      throw new ConflictException({
        code: 'EINVOICE_ACCOUNT_IN_USE',
        message: 'Bu hesapta kesilmemiş faturalar var; önce onları tamamlayın',
      });
    }
  }

  /**
   * FKC-05: takes one unit of the month's live invoice quota. One conditional UPDATE
   * on the tenant's month row; a concurrent request waits for its row lock and then
   * re-checks the condition, so two requests cannot both take the last unit.
   */
  private async reserveQuota(tx: PrismaTx, period: string) {
    const { limit, planName } = await this.limits.invoiceQuota(tx);
    await tx.eInvoiceUsage.createMany({
      data: [{ tenantId: TenantContext.requireTenantId(), period }],
      skipDuplicates: true,
    });
    const { count } = await tx.eInvoiceUsage.updateMany({
      where: { period, ...(limit === null ? {} : { consumed: { lt: limit } }) },
      data: { consumed: { increment: 1 } },
    });
    if (count === 1) return;
    const usage = await tx.eInvoiceUsage.findFirst({ where: { period }, select: { consumed: true } });
    throw limitReached(planName ?? 'FaturaKes', 'aylık fatura', {
      resource: 'monthlyInvoices',
      limit: limit ?? 0,
      current: usage?.consumed ?? limit ?? 0,
      adding: 1,
      period,
    });
  }

  /**
   * FKC-05: settles a held quota unit with the outcome, in the outcome's transaction:
   * sent → used; test or definite rejection → returned; unknown → stays held.
   */
  private async settleQuota(tx: PrismaTx, period: string, state: IssueState) {
    if (state === 'sent') {
      await tx.eInvoiceUsage.updateMany({ where: { period }, data: { used: { increment: 1 } } });
    } else if (state === 'test' || state === 'failed') {
      await tx.eInvoiceUsage.updateMany({ where: { period }, data: { consumed: { decrement: 1 } } });
    }
  }

  /** Counts an invoice that is already issued; the plan limit cannot refuse it any more. */
  private async countIssued(tx: PrismaTx, period: string) {
    await tx.eInvoiceUsage.createMany({
      data: [{ tenantId: TenantContext.requireTenantId(), period }],
      skipDuplicates: true,
    });
    await tx.eInvoiceUsage.updateMany({
      where: { period },
      data: { consumed: { increment: 1 }, used: { increment: 1 } },
    });
  }

  /** The invoice stops holding quota when its unit was returned. */
  private static releasesQuota(state: IssueState): boolean {
    return state === 'test' || state === 'failed';
  }

  /** Writes the outcome only while the row is still `sending` (no late overwrite). */
  private async finish(
    id: string,
    issue: IssueInfo,
    period: string | null,
    extra: Prisma.EInvoiceUpdateManyMutationInput = {},
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoice.updateMany({
        where: { id, issueState: 'sending' },
        data: {
          issueState: issue.state,
          issueFinishedAt: new Date(),
          issueError: issue.error ? issue.error : null,
          ...(period && EInvoiceService.releasesQuota(issue.state) ? { quotaPeriod: null } : {}),
          ...extra,
        },
      });
      if (count !== 1) this.logger.error(`e-fatura sonucu yazılamadı (durum değişmiş): ${id}`);
      else if (period) await this.settleQuota(tx, period, issue.state);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoice',
          entityId: id,
          before: { issueState: 'sending' },
          after: { issueState: issue.state, ...(extra.status ? { status: extra.status } : {}) },
        },
        tx,
      );
    });
    return this.prisma.eInvoice.findFirstOrThrow({ where: { id } });
  }

  /** Closes an unknown outcome after the user checked the integrator portal. */
  async resolve(user: AuthUser, id: string, dto: ResolveEInvoiceDto) {
    await this.assertManager(user);
    const row = await this.recoverIfStuck(await this.load(id));
    if (dto.result === 'sent') {
      // Only a live attempt can be a legal invoice; the number proves the portal check.
      // The attempt's own mode decides; the account's mode only for old rows that did not record it.
      const account = await this.prisma.eInvoiceAccount.findFirst({ where: { id: row.accountId }, select: { mode: true } });
      const attemptMode = row.quotaPeriod ? 'live' : (row.issueMode ?? account?.mode);
      if (attemptMode !== 'live') {
        throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Test modundaki gönderim kesilmiş fatura sayılamaz' });
      }
      if (!dto.providerInvoiceNo?.trim()) {
        throw invalid('VALIDATION_ERROR', 'Portaldaki fatura numarası gerekli');
      }
    }
    let r: ReturnType<typeof resolveIssue>;
    try {
      r = resolveIssue(issuable(row), dto);
    } catch (err) {
      if (err instanceof IssuanceRuleError) throw new ConflictException({ code: 'EINVOICE_STATE', message: err.message });
      throw err;
    }
    // A legal invoice always counts. An attempt that held no unit is counted now, in the month it was sent.
    const uncounted = r.markSent && !row.quotaPeriod ? quotaPeriod(row.issueStartedAt ?? new Date()) : null;
    const saved = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoice.updateMany({
        // Same attempt that was read: a resend in between must not be settled with this answer.
        where: { id, issueState: 'unknown', issueAttempts: row.issueAttempts },
        data: {
          issueState: r.issue.state,
          issueError: r.issue.error ?? null,
          ...(row.quotaPeriod && EInvoiceService.releasesQuota(r.issue.state) ? { quotaPeriod: null } : {}),
          ...(uncounted ? { quotaPeriod: uncounted } : {}),
          ...(r.markSent
            ? { status: 'sent', sentAt: new Date(), issueMode: 'live', providerInvoiceId: r.providerInvoiceNo || row.providerInvoiceId }
            : {}),
        },
      });
      if (count !== 1) throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Fatura durumu değişmiş' });
      if (row.quotaPeriod) await this.settleQuota(tx, row.quotaPeriod, r.issue.state);
      else if (uncounted) await this.countIssued(tx, uncounted);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoice',
          entityId: id,
          before: { issueState: 'unknown' },
          after: { issueState: r.issue.state, resolvedBy: 'user', ...(r.markSent ? { status: 'sent' } : {}) },
        },
        tx,
      );
      return tx.eInvoice.findFirstOrThrow({ where: { id } });
    });
    return { data: invoiceView(saved) };
  }

  /**
   * EFT-03: cancels a sent e-invoice within its Turkish legal window (e-Fatura 8d, e-Arşiv 7d).
   * Atomically claims `cancelReason` on the row before the external provider call so concurrent
   * `/cancel` and `/credit-note` requests serialize safely. A definite provider rejection releases
   * the claim; an uncertain outcome keeps it for `/cancel/resolve`. Live calls need EINVOICE_LIVE_CANCEL.
   */
  async cancelSent(user: AuthUser, id: string, dto: CancelEInvoiceDto) {
    await this.assertManager(user);
    const row = await this.recoverIfStuck(await this.load(id));
    if (row.status === 'cancelled' || row.cancelledAt !== null) {
      throw new ConflictException({
        code: 'EINVOICE_ALREADY_CANCELLED',
        message: 'Fatura zaten iptal edilmiş',
      });
    }
    if (row.status !== 'sent' || row.sentAt === null) {
      throw new ConflictException({
        code: 'EINVOICE_NOT_SENT',
        message:
          'Yalnızca kesilmiş (gönderilmiş) faturalar iptal edilebilir; taslak için taslak iptali kullanın',
      });
    }
    if (row.kind !== 'efatura' && row.kind !== 'earsiv') {
      throw invalid(
        'EINVOICE_KIND_UNKNOWN',
        'Fatura türü (e-Fatura / e-Arşiv) bilinmediği için otomatik iptal yapılamaz; entegratör portalından işlem yapın',
      );
    }
    if (row.kind === 'efatura') {
      // e-Fatura cancellation needs the buyer's consent (portal request); it is never automatic.
      throw invalid(
        'EINVOICE_CANCEL_MANUAL_REQUIRED',
        'e-Fatura iptali alıcı onayı gerektirir; iptali entegratör/GİB portalından yapın, sonra sonucu iptal sonucu işleme adımıyla kaydedin',
      );
    }
    const kind = row.kind;
    const check = checkCancelEligibility({
      status: row.status,
      kind,
      sentAt: row.sentAt,
      cancelledAt: row.cancelledAt,
    });
    if (!check.allowed) {
      throw new ConflictException({
        code: check.code ?? 'EINVOICE_STATE',
        message: check.message ?? 'Fatura iptal edilemez',
      });
    }

    // Resolve credentials and adapter before claiming: a failure here means nothing was sent.
    const c = await this.credentialsFor(row.accountId);
    const provider = this.provider(c.provider);
    if (c.creds.mode === 'live' && !liveFlag('EINVOICE_LIVE_CANCEL')) {
      // The e-Arşiv cancel endpoint is not verified yet (EFT-01 stage trial).
      throw invalid(
        'EINVOICE_CANCEL_LIVE_DISABLED',
        'Canlı e-Arşiv iptali henüz açık değil; iptali entegratör portalından yapın, sonra sonucu iptal sonucu işleme adımıyla kaydedin',
      );
    }

    // Atomic pre-claim: locks the invoice row, verifies no live credit note exists, and prevents
    // concurrent /cancel or /credit-note calls from racing during the external provider call.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoice.updateMany({
        where: { id, status: 'sent', cancelledAt: null, cancelReason: null },
        // updatedAt marks the claim time for /cancel/resolve's in-flight grace.
        data: { cancelReason: dto.reason, updatedAt: new Date() },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'EINVOICE_STATE',
          message: 'Fatura iptal işleminde veya durumu değişmiş',
        });
      }
      const existingCreditNote = await tx.eInvoice.findFirst({
        where: { creditNoteOfId: id, status: { not: 'cancelled' } },
        select: { id: true },
      });
      if (existingCreditNote) {
        throw new ConflictException({
          code: 'EINVOICE_HAS_CREDIT_NOTE',
          message: 'Aktif iade faturası bulunan fatura iptal edilemez',
        });
      }
    });

    try {
      await provider.cancel(c.creds, {
        kind,
        uuid: row.ettn,
        providerInvoiceId: row.providerInvoiceId,
        reason: dto.reason,
      });
    } catch (err) {
      const definite =
        err instanceof ProviderError &&
        (err.phase === 'prepare' ||
          (err.httpStatus !== undefined && err.httpStatus >= 400 && err.httpStatus < 500));
      if (definite) {
        // Provider definitely did not cancel: release the pre-claim so the user can retry or credit-note.
        await this.prisma.eInvoice.updateMany({
          where: { id, status: 'sent', cancelledAt: null, cancelReason: dto.reason },
          data: { cancelReason: null },
        });
        throw new UnprocessableEntityException({
          code: 'EINVOICE_CANCEL_REJECTED',
          message: err.message,
        });
      }
      // Outcome unknown (timeout, 5xx, crash): keep the claim so no credit note can be issued
      // against a possibly cancelled invoice. The user checks the portal and resolves it.
      await this.audit.record({
        action: 'UPDATE',
        module: MODULE,
        entityType: 'EInvoice',
        entityId: id,
        before: { status: 'sent' },
        after: { cancelState: 'unknown', reason: dto.reason },
      });
      throw new ConflictException({
        code: 'EINVOICE_CANCEL_UNCERTAIN',
        message:
          'İptal sonucu belirsiz; entegratör portalını kontrol edip sonucu iptal sonucu işleme adımıyla kaydedin',
      });
    }

    const cancelledAt = new Date();
    const saved = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.eInvoice.updateMany({
        where: { id, status: 'sent', cancelledAt: null, cancelReason: dto.reason },
        data: {
          status: 'cancelled',
          cancelledAt,
          cancelReason: dto.reason,
        },
      });
      const creditNote =
        count === 1
          ? await tx.eInvoice.findFirst({
              where: { creditNoteOfId: id, status: { not: 'cancelled' } },
              select: { id: true },
            })
          : null;
      if (count !== 1 || creditNote) {
        // Throwing rolls the update back; the row keeps its local state for the user to reconcile.
        throw new CancelStateChanged();
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoice',
          entityId: id,
          before: { status: 'sent' },
          after: { status: 'cancelled', reason: dto.reason },
        },
        tx,
      );
      return tx.eInvoice.findFirstOrThrow({ where: { id } });
    }).catch((err: unknown) => {
      if (err instanceof CancelStateChanged) return null;
      throw err;
    });
    if (!saved) {
      await this.audit.record({
        action: 'UPDATE',
        module: MODULE,
        entityType: 'EInvoice',
        entityId: id,
        before: { status: 'sent' },
        after: { cancelState: 'provider_cancelled_local_changed', reason: dto.reason },
      });
      throw new ConflictException({
        code: 'EINVOICE_CANCEL_STATE_CHANGED',
        message:
          'Entegratör iptali kabul etti ama fatura bu sırada değişti (iptal sonucu işlendi veya iade faturası açıldı); portal ve iade faturasını kontrol edin',
      });
    }
    return { data: invoiceView(saved) };
  }

  /**
   * EFT-03: records the outcome of a cancellation the system could not confirm.
   * - Pending claim (`cancelReason` set, outcome unknown): `cancelled` finalizes, `active` releases.
   * - e-Fatura has no automatic cancel: after the buyer-approved portal cancellation the user
   *   records it here with `result: 'cancelled'` and a reason.
   */
  async resolveCancel(user: AuthUser, id: string, dto: ResolveCancelDto) {
    await this.assertManager(user);
    const row = await this.load(id);
    if (row.status !== 'sent' || row.cancelledAt !== null) {
      throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Yalnızca kesilmiş ve iptal edilmemiş fatura için iptal sonucu işlenebilir' });
    }
    const pending = row.cancelReason !== null;
    // Manual record of a portal cancellation (e-Fatura always; e-Arşiv while live cancel is off).
    const manual = !pending && dto.result === 'cancelled' && !!dto.reason;
    if (!pending && !manual) {
      throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Faturada sonucu bekleyen bir iptal yok' });
    }
    if (pending && Date.now() - row.updatedAt.getTime() < CANCEL_CLAIM_GRACE_MS) {
      // A /cancel request may still be waiting for the integrator (login + cancel, 30 s each).
      throw new ConflictException({
        code: 'EINVOICE_CANCEL_IN_PROGRESS',
        message: 'İptal isteği hâlâ sürüyor olabilir; birkaç dakika sonra tekrar deneyin',
      });
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      if (dto.result === 'active') {
        const { count } = await tx.eInvoice.updateMany({
          where: { id, status: 'sent', cancelledAt: null, cancelReason: row.cancelReason },
          data: { cancelReason: null },
        });
        if (count !== 1) throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Fatura durumu değişmiş' });
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'EInvoice',
            entityId: id,
            before: { cancelState: 'unknown' },
            after: { cancelState: 'active', resolvedBy: 'user' },
          },
          tx,
        );
        return tx.eInvoice.findFirstOrThrow({ where: { id } });
      }

      const reason = pending ? (row.cancelReason as string) : (dto.reason as string);
      // Claim first (row lock), then check credit notes: serializes with createCreditNote.
      const { count } = await tx.eInvoice.updateMany({
        where: { id, status: 'sent', cancelledAt: null, cancelReason: pending ? row.cancelReason : null },
        data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason },
      });
      if (count !== 1) throw new ConflictException({ code: 'EINVOICE_STATE', message: 'Fatura durumu değişmiş' });
      const liveCreditNote = await tx.eInvoice.findFirst({
        where: { creditNoteOfId: id, status: { not: 'cancelled' } },
        select: { id: true },
      });
      if (liveCreditNote) {
        throw new ConflictException({
          code: 'EINVOICE_HAS_CREDIT_NOTE',
          message: 'Aktif iade faturası bulunan fatura iptal edilemez',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'EInvoice',
          entityId: id,
          before: { status: 'sent' },
          after: { status: 'cancelled', reason, resolvedBy: 'user', manual },
        },
        tx,
      );
      return tx.eInvoice.findFirstOrThrow({ where: { id } });
    });
    return { data: invoiceView(saved) };
  }

  /**
   * EFT-03: creates a credit note (iade faturası) draft from a sent SATIS invoice.
   * Locks the original invoice row inside the transaction (serialized with `cancelSent`)
   * and relies on `e_invoices_credit_note_live_key` to prevent duplicate live credit notes.
   */
  async createCreditNote(
    user: AuthUser,
    originalId: string,
    dto: CreateCreditNoteDto,
  ) {
    await this.assertManager(user);
    const original = await this.load(originalId);
    if (
      original.status !== 'sent' ||
      original.cancelledAt !== null ||
      original.cancelReason !== null ||
      original.invoiceType !== 'SATIS'
    ) {
      throw new ConflictException({
        code: 'EINVOICE_CREDIT_NOTE_NOT_ALLOWED',
        message:
          'İade faturası yalnızca kesilmiş ve iptal edilmemiş satış faturaları için oluşturulabilir',
      });
    }

    let built: ReturnType<typeof buildCreditNoteLines>;
    try {
      built = buildCreditNoteLines(
        original.lines as unknown as InvoiceLine[],
        dto.items,
      );
    } catch (err) {
      if (err instanceof CreditNoteRuleError) {
        throw invalid(err.code, err.message);
      }
      throw err;
    }

    const defaultNote = original.providerInvoiceId
      ? `${original.providerInvoiceId} no'lu faturanın iadesi`
      : 'İade faturası';

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Row-level lock & re-check serialized against cancelSent's pre-claim.
        const { count } = await tx.eInvoice.updateMany({
          where: {
            id: original.id,
            status: 'sent',
            cancelledAt: null,
            cancelReason: null,
            invoiceType: 'SATIS',
          },
          data: { updatedAt: new Date() },
        });
        if (count !== 1) {
          throw new ConflictException({
            code: 'EINVOICE_CREDIT_NOTE_NOT_ALLOWED',
            message:
              'İade faturası yalnızca kesilmiş ve iptal edilmemiş satış faturaları için oluşturulabilir',
          });
        }

        // Verify original account is still active; otherwise fall back to company's active account.
        let accountId = original.accountId;
        const origAcc = await tx.eInvoiceAccount.findFirst({
          where: { id: original.accountId, isActive: true, deletedAt: null },
          select: { id: true },
        });
        if (!origAcc) {
          const fallbackAcc = await tx.eInvoiceAccount.findFirst({
            where: { companyId: original.companyId, isActive: true, deletedAt: null },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          });
          if (!fallbackAcc) {
            throw invalid(
              'EINVOICE_ACCOUNT_MISSING',
              'Firma için etkin bir e-fatura entegratör hesabı yok',
            );
          }
          accountId = fallbackAcc.id;
        }

        const row = await tx.eInvoice.create({
          data: {
            tenantId: TenantContext.requireTenantId(),
            companyId: original.companyId,
            accountId,
            orderId: original.orderId,
            ettn: randomUUID(),
            profile: original.profile,
            invoiceType: 'IADE',
            creditNoteOfId: original.id,
            status: 'draft',
            currency: original.currency,
            netTotal: D(built.netTotal),
            vatTotal: D(built.vatTotal),
            grossTotal: D(built.grossTotal),
            discountTotal: D(built.discountTotal),
            lines: built.lines as unknown as Prisma.InputJsonValue,
            note: dto.note?.trim() || defaultNote,
            createdBy: user.sub,
          },
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'EInvoice',
            entityId: row.id,
            after: {
              invoiceType: 'IADE',
              creditNoteOfId: original.id,
              orderId: original.orderId,
              grossTotal: built.grossTotal,
            },
          },
          tx,
        );
        return row;
      });
      return { data: invoiceView(created) };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'EINVOICE_CREDIT_NOTE_EXISTS',
          message: 'Bu fatura için iptal edilmemiş bir iade faturası zaten var',
        });
      }
      throw error;
    }
  }
}
