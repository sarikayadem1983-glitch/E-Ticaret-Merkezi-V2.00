import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CompaniesService } from '../companies/companies.service.js';
import { InjectPrisma, type TenantPrismaClient } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  DesktopMigrationImportDto,
  DesktopMigrationPreviewDto,
} from './e-invoice.dto.js';
import { MANAGE } from './e-invoice.service.js';
import {
  DesktopBackupError,
  type DesktopSnapshot,
  openDesktopBackup,
  parseDesktopSnapshot,
} from './engine/desktop-backup.js';

const MODULE = 'e-invoice';
const D = (v: string) => new Prisma.Decimal(v);

const CREDENTIAL_REMINDER =
  'Masaüstü entegratör ve pazaryeri kimlik bilgileri güvenlik gereği taşınmaz; bulut ayarlarından yeniden girilmelidir.';

/**
 * FKC-04: Optional, customer-confirmed migration from desktop FaturaKes backups
 * into cloud `orders` + `e_invoices`.
 *
 * Invariants:
 * - Zero desktop credentials ever enter the database, logs, or responses.
 * - Zero customer PII from desktop backups is stored on `orders` or `e_invoices`.
 * - Strictly idempotent: repeated imports skip already-present orders/invoices.
 * - Cross-company order/ETTN collisions inside the same tenant are rejected explicitly (409).
 * - Imported `sent` invoices participate in DB partial unique `(tenant_id, order_id) WHERE status <> 'cancelled' AND invoice_type = 'SATIS'`,
 *   making post-migration double invoicing impossible.
 * - Historical desktop invoices do not consume cloud monthly quota (`quotaPeriod = null`).
 */
@Injectable()
export class DesktopMigrationService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
  ) {}

  private async assertCompanyAndAccount(
    user: AuthUser,
    companyId: string,
    accountId: string,
  ): Promise<void> {
    if (!(await this.access.hasTenantPermission(user.sub, MANAGE))) {
      throw new ForbiddenException('Yetki yok');
    }
    const [company] = await this.companies.activeByIds([companyId]);
    if (!company) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Firma bulunamadı' });
    }
    const account = await this.prisma.eInvoiceAccount.findFirst({
      where: { id: accountId, companyId, deletedAt: null },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Entegratör hesabı bulunamadı',
      });
    }
  }

  private async decodeBackup(
    dto: DesktopMigrationPreviewDto,
    companyId: string,
  ): Promise<DesktopSnapshot> {
    try {
      if (dto.envelope !== undefined) {
        return await openDesktopBackup(dto.envelope, dto.password ?? '', companyId);
      }
      if (dto.snapshot !== undefined) {
        return parseDesktopSnapshot(dto.snapshot, companyId);
      }
    } catch (err) {
      if (err instanceof DesktopBackupError) {
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }
    throw new UnprocessableEntityException({
      code: 'INVALID_BACKUP_FORMAT',
      message: 'Şifreli yedek zarfı (envelope + password) veya snapshot gönderilmelidir.',
    });
  }

  async preview(user: AuthUser, companyId: string, dto: DesktopMigrationPreviewDto) {
    await this.assertCompanyAndAccount(user, companyId, dto.accountId);
    const snap = await this.decodeBackup(dto, companyId);
    const includeDrafts = dto.includeDrafts === true;

    const orderKey = (ch: string, extNo: string) => `${ch}\u0000${extNo}`;
    const allExtNos = [
      ...new Set([
        ...snap.orders.map((o) => o.externalOrderNo),
        ...snap.invoices.map((i) => i.externalOrderNo),
      ]),
    ];

    const existingOrders = allExtNos.length
      ? await this.prisma.order.findMany({
          where: { externalOrderNo: { in: allExtNos } },
          select: { id: true, companyId: true, channel: true, externalOrderNo: true },
        })
      : [];

    const sameCompanyOrderMap = new Map<string, string>();
    const otherCompanyOrderKeys = new Set<string>();
    for (const o of existingOrders) {
      if (!o.externalOrderNo) continue;
      const k = orderKey(o.channel, o.externalOrderNo);
      if (o.companyId === companyId) sameCompanyOrderMap.set(k, o.id);
      else otherCompanyOrderKeys.add(k);
    }

    let newOrderCount = 0;
    let existingOrderCount = 0;
    let companyConflictCount = 0;
    const plannedOrderKeys = new Set<string>();

    for (const o of snap.orders) {
      const k = orderKey(o.channel, o.externalOrderNo);
      if (otherCompanyOrderKeys.has(k)) {
        companyConflictCount++;
      } else if (sameCompanyOrderMap.has(k) || plannedOrderKeys.has(k)) {
        existingOrderCount++;
      } else {
        plannedOrderKeys.add(k);
        newOrderCount++;
      }
    }

    const ettns = snap.invoices.map((i) => i.ettn);
    const existingEttnRows = ettns.length
      ? await this.prisma.eInvoice.findMany({
          where: { ettn: { in: ettns } },
          select: { ettn: true, companyId: true },
        })
      : [];
    const sameCompanyEttns = new Set<string>();
    const otherCompanyEttns = new Set<string>();
    for (const r of existingEttnRows) {
      const e = r.ettn.toLowerCase();
      if (r.companyId === companyId) sameCompanyEttns.add(e);
      else otherCompanyEttns.add(e);
    }

    const matchedOrderIds = [...sameCompanyOrderMap.values()];
    const ordersWithLiveInvoice = matchedOrderIds.length
      ? new Set(
          (
            await this.prisma.eInvoice.findMany({
              where: {
                companyId,
                orderId: { in: matchedOrderIds },
                status: { not: 'cancelled' },
                invoiceType: 'SATIS',
              },
              select: { orderId: true },
            })
          ).map((r) => r.orderId),
        )
      : new Set<string>();

    let newSentCount = 0;
    let newCancelledCount = 0;
    let newDraftCount = 0;
    let skippedDuplicateCount = 0;
    let skippedDraftCount = 0;
    let ettnConflictCount = 0;

    const plannedLiveOrderKeys = new Set<string>();
    for (const inv of snap.invoices) {
      if (inv.status === 'draft' && !includeDrafts) {
        skippedDraftCount++;
        continue;
      }
      const key = orderKey(inv.channel, inv.externalOrderNo);
      const ettnLower = inv.ettn.toLowerCase();
      if (otherCompanyOrderKeys.has(key)) {
        companyConflictCount++;
        continue;
      }
      if (otherCompanyEttns.has(ettnLower)) {
        ettnConflictCount++;
        continue;
      }
      const existingOrderId = sameCompanyOrderMap.get(key);
      const alreadyByEttn = sameCompanyEttns.has(ettnLower);
      const alreadyLiveForOrder =
        inv.status !== 'cancelled' &&
        ((existingOrderId !== undefined && ordersWithLiveInvoice.has(existingOrderId)) ||
          plannedLiveOrderKeys.has(key));

      if (alreadyByEttn || alreadyLiveForOrder) {
        skippedDuplicateCount++;
        continue;
      }
      if (inv.status !== 'cancelled') plannedLiveOrderKeys.add(key);

      if (inv.status === 'sent') newSentCount++;
      else if (inv.status === 'cancelled') newCancelledCount++;
      else newDraftCount++;
    }

    return {
      data: {
        dryRun: true,
        exportedAt: snap.exportedAt,
        companyHint: snap.companyHint,
        credentialsImported: false,
        strippedCredentialKeys: snap.strippedCredentialKeys,
        credentialReminder: CREDENTIAL_REMINDER,
        orders: {
          total: snap.orders.length,
          newCount: newOrderCount,
          existingCount: existingOrderCount,
          companyConflictCount,
        },
        invoices: {
          total: snap.invoices.length,
          newSentCount,
          newCancelledCount,
          newDraftCount,
          skippedDuplicateCount,
          skippedDraftCount,
          ettnConflictCount,
        },
      },
    };
  }

  async importBackup(user: AuthUser, companyId: string, dto: DesktopMigrationImportDto) {
    if (dto.confirm !== true) {
      throw new UnprocessableEntityException({
        code: 'CONFIRMATION_REQUIRED',
        message: 'Masaüstü veri taşıma işlemi için açık onay (confirm: true) gereklidir.',
      });
    }
    await this.assertCompanyAndAccount(user, companyId, dto.accountId);
    const snap = await this.decodeBackup(dto, companyId);
    const includeDrafts = dto.includeDrafts === true;
    const tenantId = TenantContext.requireTenantId();

    const orderKey = (ch: string, extNo: string) => `${ch}\u0000${extNo}`;
    const sentOrderKeys = new Set(
      snap.invoices
        .filter((i) => i.status === 'sent')
        .map((i) => orderKey(i.channel, i.externalOrderNo)),
    );

    const summary = await this.prisma.$transaction(
      async (tx) => {
        const orderByKey = new Map<string, { id: string; status: string }>();
        const otherCompanyOrderKeys = new Set<string>();
        let importedOrders = 0;
        let skippedOrders = 0;

        const allExtNos = [
          ...new Set([
            ...snap.orders.map((o) => o.externalOrderNo),
            ...snap.invoices.map((i) => i.externalOrderNo),
          ]),
        ];
        if (allExtNos.length > 0) {
          const existing = await tx.order.findMany({
            where: { externalOrderNo: { in: allExtNos } },
            select: { id: true, companyId: true, channel: true, externalOrderNo: true, status: true },
          });
          for (const o of existing) {
            if (!o.externalOrderNo) continue;
            const k = orderKey(o.channel, o.externalOrderNo);
            if (o.companyId === companyId) orderByKey.set(k, { id: o.id, status: o.status });
            else otherCompanyOrderKeys.add(k);
          }
        }

        for (const o of snap.orders) {
          const key = orderKey(o.channel, o.externalOrderNo);
          if (otherCompanyOrderKeys.has(key)) {
            throw new ConflictException({
              code: 'ORDER_COMPANY_CONFLICT',
              message: `Sipariş (${o.channel}/${o.externalOrderNo}) aynı tenant içinde başka bir firmaya ait; taşıma durduruldu.`,
            });
          }
          if (orderByKey.has(key)) {
            skippedOrders++;
            continue;
          }
          const newOrderId = randomUUID();
          const initialStatus = sentOrderKeys.has(key) ? 'invoiced' : 'created';
          await tx.order.create({
            data: {
              id: newOrderId,
              tenantId,
              companyId,
              channel: o.channel,
              channelAccountId: null,
              externalOrderNo: o.externalOrderNo,
              status: initialStatus,
              currency: o.currency,
              subtotal: D(o.subtotal),
              discountTotal: D(o.discountTotal),
              channelDiscountTotal: D('0.00'),
              shippingTotal: D(o.shippingTotal),
              total: D(o.total),
              orderedAt: o.orderedAt,
              customerId: null,
              items: {
                create: o.lines.map((l, idx) => ({
                  id: randomUUID(),
                  variantId: null,
                  externalLineId: `fk-${o.desktopId}-${idx + 1}`.slice(0, 100),
                  sku: l.sku,
                  name: l.name,
                  quantity: l.quantity,
                  unitPrice: D(l.unitPriceGross),
                  discount: D('0.00'),
                  vatRate: D(l.vatRate),
                  lineTotal: D(l.lineTotal),
                })),
              },
            },
          });
          orderByKey.set(key, { id: newOrderId, status: initialStatus });
          importedOrders++;
        }

        const ettns = snap.invoices.map((i) => i.ettn);
        const existingEttnRows = ettns.length
          ? await tx.eInvoice.findMany({
              where: { ettn: { in: ettns } },
              select: { ettn: true, companyId: true },
            })
          : [];
        const sameCompanyEttns = new Set<string>();
        const otherCompanyEttns = new Set<string>();
        for (const r of existingEttnRows) {
          const e = r.ettn.toLowerCase();
          if (r.companyId === companyId) sameCompanyEttns.add(e);
          else otherCompanyEttns.add(e);
        }

        const allOrderIds = [...orderByKey.values()].map((x) => x.id);
        const liveOrderIds = allOrderIds.length
          ? new Set(
              (
                await tx.eInvoice.findMany({
                  where: {
                    companyId,
                    orderId: { in: allOrderIds },
                    status: { not: 'cancelled' },
                    invoiceType: 'SATIS',
                  },
                  select: { orderId: true },
                })
              ).map((r) => r.orderId),
            )
          : new Set<string>();

        let importedInvoices = 0;
        let skippedInvoices = 0;
        let skippedDrafts = 0;

        for (const inv of snap.invoices) {
          if (inv.status === 'draft' && !includeDrafts) {
            skippedDrafts++;
            continue;
          }
          const ettnLower = inv.ettn.toLowerCase();
          if (otherCompanyEttns.has(ettnLower)) {
            throw new ConflictException({
              code: 'ETTN_COMPANY_CONFLICT',
              message: `Fatura ETTN (${inv.ettn}) aynı tenant içinde başka bir firmaya ait; taşıma durduruldu.`,
            });
          }
          if (sameCompanyEttns.has(ettnLower)) {
            skippedInvoices++;
            continue;
          }

          const key = orderKey(inv.channel, inv.externalOrderNo);
          if (otherCompanyOrderKeys.has(key)) {
            throw new ConflictException({
              code: 'ORDER_COMPANY_CONFLICT',
              message: `Faturanın bağlı olduğu sipariş (${inv.channel}/${inv.externalOrderNo}) başka bir firmaya ait; taşıma durduruldu.`,
            });
          }

          let ordEntry = orderByKey.get(key);
          if (!ordEntry) {
            const newOrderId = randomUUID();
            const initialStatus = inv.status === 'sent' ? 'invoiced' : 'created';
            await tx.order.create({
              data: {
                id: newOrderId,
                tenantId,
                companyId,
                channel: inv.channel,
                channelAccountId: null,
                externalOrderNo: inv.externalOrderNo,
                status: initialStatus,
                currency: inv.currency,
                subtotal: D(inv.totals.gross),
                discountTotal: D(inv.totals.discount),
                channelDiscountTotal: D('0.00'),
                shippingTotal: D('0.00'),
                total: D(inv.totals.gross),
                orderedAt: inv.sentAt ?? new Date(),
                customerId: null,
              },
            });
            ordEntry = { id: newOrderId, status: initialStatus };
            orderByKey.set(key, ordEntry);
            importedOrders++;
          }

          if (inv.status !== 'cancelled' && liveOrderIds.has(ordEntry.id)) {
            skippedInvoices++;
            continue;
          }

          await tx.eInvoice.create({
            data: {
              id: randomUUID(),
              tenantId,
              companyId,
              accountId: dto.accountId,
              orderId: ordEntry.id,
              ettn: inv.ettn,
              profile: inv.profile,
              invoiceType: 'SATIS',
              creditNoteOfId: null,
              kind: inv.kind,
              status: inv.status,
              issueState: inv.status === 'draft' ? null : 'sent',
              issueAttempts: inv.status === 'draft' ? 0 : 1,
              issueStartedAt: inv.sentAt,
              issueFinishedAt: inv.sentAt,
              issueError: null,
              issueMode: inv.status === 'draft' ? null : 'live',
              providerInvoiceId: inv.providerInvoiceId,
              // Historical desktop invoices never consume cloud monthly quota.
              quotaPeriod: null,
              currency: inv.currency,
              netTotal: D(inv.totals.net),
              vatTotal: D(inv.totals.vat),
              grossTotal: D(inv.totals.gross),
              discountTotal: D(inv.totals.discount),
              lines: inv.lines as unknown as Prisma.InputJsonValue,
              note: inv.note,
              createdBy: user.sub,
              sentAt: inv.sentAt,
              cancelledAt: inv.cancelledAt,
              cancelReason: inv.cancelReason,
            },
          });

          // If an existing cloud order was still 'created', reflect that it now has a sent invoice.
          if (inv.status === 'sent' && ordEntry.status === 'created') {
            await tx.order.update({
              where: { id: ordEntry.id },
              data: { status: 'invoiced' },
            });
            ordEntry.status = 'invoiced';
          }

          sameCompanyEttns.add(ettnLower);
          if (inv.status !== 'cancelled') liveOrderIds.add(ordEntry.id);
          importedInvoices++;
        }

        const result = {
          importedOrders,
          skippedOrders,
          importedInvoices,
          skippedInvoices,
          skippedDrafts,
          credentialsImported: false,
          strippedCredentialKeys: snap.strippedCredentialKeys,
          credentialReminder: CREDENTIAL_REMINDER,
        };

        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'DesktopMigration',
            entityId: companyId,
            after: {
              companyId,
              accountId: dto.accountId,
              importedOrders,
              skippedOrders,
              importedInvoices,
              skippedInvoices,
              skippedDrafts,
              credentialsImported: false,
            },
          },
          tx,
        );

        return result;
      },
      { timeout: 30_000 },
    );

    return { data: summary };
  }
}
