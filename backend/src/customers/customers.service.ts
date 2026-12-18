import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CREDENTIAL_CIPHER } from '../channels/channels.service.js';
import type {
  CredentialCipher,
  EncryptedCredentials,
} from '../channels/credential-cipher.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  type CustomerPii,
  flattenPii,
  maskCustomerEmail,
  maskName,
  maskPhone,
  unflattenPii,
} from './customer-pii.js';
import type { ListCustomersQuery } from './customers.dto.js';

export const CUSTOMERS_READ = 'customers:read';
export const CUSTOMERS_PII = 'customers:pii';

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Müşteri bulunamadı' });

const FIELDS = {
  id: true,
  companyId: true,
  channel: true,
  channelAccountId: true,
  externalCustomerId: true,
  city: true,
  district: true,
  piiCiphertext: true,
  piiIv: true,
  piiTag: true,
  piiWrappedDek: true,
  piiDekIv: true,
  piiDekTag: true,
  piiKekId: true,
  anonymizedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerSelect;

type Row = Prisma.CustomerGetPayload<{ select: typeof FIELDS }>;

/** One marketplace customer, already validated by the channel adapter. */
export interface ChannelCustomerInput {
  companyId: string;
  channel: string;
  channelAccountId: string;
  externalCustomerId: string;
  city: string | null;
  district: string | null;
  pii: CustomerPii;
}

/** Prisma Bytes take a Uint8Array over a plain ArrayBuffer. */
const bytes = (b: Buffer) => new Uint8Array(b);

const NO_PII = {
  piiCiphertext: null,
  piiIv: null,
  piiTag: null,
  piiWrappedDek: null,
  piiDekIv: null,
  piiDekTag: null,
  piiKekId: null,
} as const;

/**
 * CRM-01. Personal data is stored only encrypted and leaves the server masked,
 * unless a member with customers:pii asks for it (audited as PII_READ). Nothing
 * here logs a personal value: errors carry ids and codes only.
 */
@Injectable()
export class CustomersService {
  private readonly logger = new Logger(CustomersService.name);

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    @Inject(CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher | null,
  ) {}

  private identity(id: string) {
    return {
      tenantId: TenantContext.requireTenantId(),
      accountId: id,
      channel: 'customer',
    };
  }

  private encrypt(id: string, pii: CustomerPii) {
    if (!this.cipher) {
      // No values, only the id: the import keeps the customer without personal data.
      this.logger.warn(
        `CHANNEL_KEKS yok; müşteri kişisel verisi saklanmadı: ${id}`,
      );
      return NO_PII;
    }
    const e = this.cipher.encrypt(this.identity(id), flattenPii(pii));
    return {
      piiCiphertext: bytes(e.ciphertext),
      piiIv: bytes(e.iv),
      piiTag: bytes(e.tag),
      piiWrappedDek: bytes(e.wrappedDek),
      piiDekIv: bytes(e.dekIv),
      piiDekTag: bytes(e.dekTag),
      piiKekId: e.kekId,
    };
  }

  /** Decrypted personal data, or null (none stored, anonymized, no key, or unreadable). */
  private decrypt(row: Row): CustomerPii | null {
    if (!this.cipher || row.anonymizedAt || !row.piiCiphertext) return null;
    try {
      return unflattenPii(
        this.cipher.decrypt(this.identity(row.id), this.record(row)),
      );
    } catch {
      // Id only: never the value.
      this.logger.warn(`Müşteri kişisel verisi çözülemedi: ${row.id}`);
      return null;
    }
  }

  private record(row: Row): EncryptedCredentials {
    return {
      ciphertext: Buffer.from(row.piiCiphertext!),
      iv: Buffer.from(row.piiIv!),
      tag: Buffer.from(row.piiTag!),
      wrappedDek: Buffer.from(row.piiWrappedDek!),
      dekIv: Buffer.from(row.piiDekIv!),
      dekTag: Buffer.from(row.piiDekTag!),
      kekId: row.piiKekId!,
    };
  }

  /**
   * Inside the order import transaction (INT-TY-03a). Creates or refreshes the
   * customer and returns its id. An anonymized customer is never refilled.
   */
  async upsertFromChannel(
    tx: PrismaTx,
    input: ChannelCustomerInput,
  ): Promise<string> {
    const key = {
      channelAccountId: input.channelAccountId,
      externalCustomerId: input.externalCustomerId,
    };
    let existing = await tx.customer.findFirst({
      where: key,
      select: { id: true, anonymizedAt: true },
    });
    if (!existing) {
      const id = randomUUID();
      // ON CONFLICT DO NOTHING: a concurrent import of the same customer does not
      // abort this transaction; the row it created is refreshed below instead.
      const { count } = await tx.customer.createMany({
        data: [
          {
            id,
            tenantId: TenantContext.requireTenantId(),
            companyId: input.companyId,
            channel: input.channel,
            ...key,
            city: input.city,
            district: input.district,
            ...this.encrypt(id, input.pii),
          },
        ],
        skipDuplicates: true,
      });
      if (count === 1) return id;
      existing = await tx.customer.findFirst({
        where: key,
        select: { id: true, anonymizedAt: true },
      });
      if (!existing) throw new Error('customer upsert lost its row');
    }
    if (existing.anonymizedAt) return existing.id;
    // anonymizedAt: null guard: an erasure that committed meanwhile wins (count 0).
    await tx.customer.updateMany({
      where: { id: existing.id, anonymizedAt: null },
      data: {
        city: input.city,
        district: input.district,
        ...this.encrypt(existing.id, input.pii),
      },
    });
    return existing.id;
  }

  /**
   * ORD-04: a customer typed in for a phone or manual order, inside the order's
   * transaction. Without a cipher it is refused: the data would be lost.
   */
  async createManual(
    tx: PrismaTx,
    input: { companyId: string; pii: CustomerPii },
  ): Promise<string> {
    if (!this.cipher) {
      throw new ServiceUnavailableException({
        code: 'PII_KEY_MISSING',
        message: 'Müşteri bilgisi saklanamıyor: şifreleme anahtarı tanımlı değil',
      });
    }
    const id = randomUUID();
    await tx.customer.create({
      data: {
        id,
        tenantId: TenantContext.requireTenantId(),
        companyId: input.companyId,
        channel: 'manual',
        city: input.pii.shipping?.city ?? null,
        district: input.pii.shipping?.district ?? null,
        ...this.encrypt(id, input.pii),
      },
    });
    return id;
  }

  /** Current tenant: customers still not under the active KEK (R-30 verification). */
  async pendingRewrap(): Promise<number> {
    const cipher = this.cipher;
    if (!cipher) return 0;
    return this.prisma.customer.count({
      where: { piiKekId: { not: cipher.activeKekId } },
    });
  }

  /**
   * Key rotation: re-wraps customer DEKs not under the active KEK (ciphertext
   * unchanged). Run together with ChannelsService.rewrapAll before retiring a
   * KEK (SECURITY.md). Counts only; never values.
   */
  async rewrapAll(batch = 100): Promise<{ rewrapped: number; failed: number }> {
    const cipher = this.cipher;
    if (!cipher) return { rewrapped: 0, failed: 0 };
    let rewrapped = 0;
    let failed = 0;
    let afterId: string | undefined;
    for (;;) {
      const rows = await this.prisma.customer.findMany({
        where: {
          piiKekId: { not: cipher.activeKekId },
          ...(afterId ? { id: { gt: afterId } } : {}),
        },
        select: FIELDS,
        orderBy: { id: 'asc' },
        take: batch,
      });
      if (rows.length === 0) break;
      afterId = rows[rows.length - 1].id;
      for (const row of rows) {
        try {
          const w = cipher.rewrap(this.identity(row.id), this.record(row));
          const { count } = await this.prisma.customer.updateMany({
            where: { id: row.id, piiKekId: row.piiKekId },
            data: {
              piiWrappedDek: bytes(w.wrappedDek),
              piiDekIv: bytes(w.dekIv),
              piiDekTag: bytes(w.dekTag),
              piiKekId: w.kekId,
            },
          });
          if (count === 1) rewrapped++;
        } catch {
          failed++;
          this.logger.error(`Müşteri anahtarı yenilenemedi: ${row.id}`);
        }
      }
    }
    return { rewrapped, failed };
  }

  private masked(row: Row) {
    const pii = this.decrypt(row);
    return {
      id: row.id,
      companyId: row.companyId,
      channel: row.channel,
      externalCustomerId: row.externalCustomerId,
      name: pii
        ? maskName([pii.firstName, pii.lastName].filter(Boolean).join(' '))
        : null,
      email: pii ? maskCustomerEmail(pii.email) : null,
      phone: pii ? maskPhone(pii.phone ?? pii.shipping?.phone ?? null) : null,
      city: row.city,
      district: row.district,
      anonymized: row.anonymizedAt !== null,
      piiAvailable: pii !== null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async assertPermission(
    user: AuthUser,
    companyId: string,
    permission: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound();
      throw error;
    }
  }

  async list(user: AuthUser, q: ListCustomersQuery) {
    const scope = await this.access.companyScope(user, CUSTOMERS_READ);
    const companyIds =
      scope === null
        ? q.company_id
          ? [q.company_id]
          : undefined
        : q.company_id
          ? scope.filter((id) => id === q.company_id)
          : scope;
    const where: Prisma.CustomerWhereInput = {
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      ...(q.search ? { externalCustomerId: { startsWith: q.search } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: FIELDS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.per_page,
        take: q.per_page,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return {
      data: rows.map((r) => this.masked(r)),
      meta: { page: q.page, per_page: q.per_page, total },
    };
  }

  private async load(user: AuthUser, id: string, permission: string) {
    const row = await this.prisma.customer.findFirst({
      where: { id },
      select: FIELDS,
    });
    if (!row) throw notFound();
    await this.assertPermission(user, row.companyId, CUSTOMERS_READ);
    if (permission !== CUSTOMERS_READ) {
      await this.assertPermission(user, row.companyId, permission);
    }
    return row;
  }

  /** Masked by default; `reveal` needs customers:pii and is audited (field names only). */
  async get(user: AuthUser, id: string, reveal: boolean) {
    const row = await this.load(
      user,
      id,
      reveal ? CUSTOMERS_PII : CUSTOMERS_READ,
    );
    const view = this.masked(row);
    if (!reveal) return { data: view };
    const pii = this.decrypt(row);
    if (!pii) return { data: { ...view, pii: null } };
    await this.audit.record({
      action: 'PII_READ',
      module: 'customers',
      entityType: 'Customer',
      entityId: row.id,
      after: { fields: Object.keys(flattenPii(pii)).sort() },
    });
    return { data: { ...view, pii } };
  }

  /**
   * SHP-04: the shipping block a printed cargo label needs. Same access as a
   * reveal (customers:pii, audited as PII_READ with field names only). Returns
   * null when there is no stored (or no longer stored) shipping address.
   */
  async shippingForLabel(user: AuthUser, id: string, orderId?: string) {
    const row = await this.load(user, id, CUSTOMERS_PII);
    const pii = this.decrypt(row);
    const ship = pii?.shipping;
    if (!pii || !ship?.address) return null;
    const name =
      ship.fullName ??
      ([pii.firstName, pii.lastName].filter(Boolean).join(' ') || null);
    const label = {
      name,
      phone: ship.phone ?? pii.phone,
      address: ship.address,
      district: ship.district,
      city: ship.city,
    };
    await this.audit.record({
      action: 'PII_READ',
      module: 'customers',
      entityType: 'Customer',
      entityId: row.id,
      after: {
        purpose: 'shipping_label',
        orderId,
        fields: Object.entries(label)
          .filter(([, v]) => v)
          .map(([k]) => k)
          .sort(),
      },
    });
    return label;
  }

  /** KVKK erasure: irreversible; the row stays so orders keep their reference. */
  async anonymize(user: AuthUser, id: string) {
    const row = await this.load(user, id, CUSTOMERS_PII);
    if (row.anonymizedAt) return { data: this.masked(row) };
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.customer.updateMany({
        where: { id: row.id, anonymizedAt: null },
        data: {
          ...NO_PII,
          city: null,
          district: null,
          anonymizedAt: new Date(),
        },
      });
      if (count === 1) {
        await this.audit.record(
          {
            action: 'PII_ERASED',
            module: 'customers',
            entityType: 'Customer',
            entityId: row.id,
          },
          tx,
        );
      }
      return tx.customer.findFirstOrThrow({
        where: { id: row.id },
        select: FIELDS,
      });
    });
    return { data: this.masked(updated) };
  }
}
