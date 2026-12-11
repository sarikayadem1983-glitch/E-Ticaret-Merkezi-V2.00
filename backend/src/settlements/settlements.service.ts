import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { ChannelsService } from '../channels/channels.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { reconcileSettlements } from './reconciliation.engine.js';
import {
  HepsiburadaSettlementFetcher,
  TrendyolSettlementFetcher,
  type NormalizedSettlementItem,
  type SettlementChannel,
  type SettlementFetcher,
} from './settlement-fetcher.js';
import type {
  ImportSettlementsDto,
  ListSettlementsQuery,
  ReconciliationQuery,
  SyncSettlementsDto,
} from './settlements.dto.js';

const MODULE = 'settlements';

@Injectable()
export class SettlementsService {
  private readonly fetchers: Map<SettlementChannel, SettlementFetcher>;

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly channels: ChannelsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {
    this.fetchers = new Map<SettlementChannel, SettlementFetcher>([
      ['trendyol', new TrendyolSettlementFetcher()],
      ['hepsiburada', new HepsiburadaSettlementFetcher()],
    ]);
  }

  private async assertCompanyAccess(
    user: AuthUser,
    companyId: string,
    permission: string,
  ) {
    await this.access.assertCompanyPermission(user, companyId, permission);
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException({
        code: 'COMPANY_NOT_FOUND',
        message: 'Firma bulunamadı',
      });
    }
  }

  /** Live marketplace finance API sync. Fail-closed unless SETTLEMENTS_LIVE_CALLS=true. */
  async syncFromChannel(
    user: AuthUser,
    companyId: string,
    dto: SyncSettlementsDto,
  ) {
    await this.assertCompanyAccess(user, companyId, 'orders:write');

    if (this.config.get<string>('SETTLEMENTS_LIVE_CALLS') !== 'true') {
      throw new ServiceUnavailableException({
        code: 'SETTLEMENTS_LIVE_DISABLED',
        message:
          'Canlı hakediş API çağrıları kapalı (SETTLEMENTS_LIVE_CALLS=true gerekli)',
      });
    }

    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate.getTime() <= startDate.getTime()
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_DATE_RANGE',
        message: 'Bitiş tarihi başlangıç tarihinden sonra olmalıdır',
      });
    }

    const account = await this.prisma.channelAccount.findFirst({
      where: {
        id: dto.channelAccountId,
        companyId,
        channel: dto.channel,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException({
        code: 'CHANNEL_ACCOUNT_NOT_FOUND',
        message: 'Kanal hesabı bulunamadı',
      });
    }

    const credentials = await this.channels.credentialsFor(
      companyId,
      dto.channelAccountId,
    );
    const fetcher = this.fetchers.get(dto.channel);
    if (!fetcher) {
      throw new UnprocessableEntityException({
        code: 'UNSUPPORTED_CHANNEL',
        message: 'Desteklenmeyen hakediş kanalı',
      });
    }

    const items = await fetcher.fetch(credentials, { startDate, endDate });
    return this.ingestNormalized(
      user,
      companyId,
      dto.channel,
      dto.channelAccountId,
      items,
    );
  }

  /** Direct normalized settlement ingestion (idempotent, links items to matching orders). */
  async importItems(
    user: AuthUser,
    companyId: string,
    dto: ImportSettlementsDto,
  ) {
    await this.assertCompanyAccess(user, companyId, 'orders:write');

    if (dto.channelAccountId) {
      const account = await this.prisma.channelAccount.findFirst({
        where: {
          id: dto.channelAccountId,
          companyId,
          channel: dto.channel,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!account) {
        throw new NotFoundException({
          code: 'CHANNEL_ACCOUNT_NOT_FOUND',
          message: 'Kanal hesabı bulunamadı',
        });
      }
    }

    const normalized: NormalizedSettlementItem[] = dto.items.map((item) => ({
      externalSettlementId: item.externalSettlementId.trim(),
      externalOrderNo: item.externalOrderNo?.trim() || null,
      transactionType: item.transactionType,
      grossAmount: new Prisma.Decimal(item.grossAmount).toFixed(2),
      commissionAmount: new Prisma.Decimal(item.commissionAmount ?? '0').toFixed(
        2,
      ),
      deductionAmount: new Prisma.Decimal(item.deductionAmount ?? '0').toFixed(2),
      netAmount: new Prisma.Decimal(item.netAmount).toFixed(2),
      currency: (item.currency ?? 'TRY').toUpperCase(),
      settledAt: new Date(item.settledAt),
    }));

    return this.ingestNormalized(
      user,
      companyId,
      dto.channel,
      dto.channelAccountId ?? null,
      normalized,
    );
  }

  async list(user: AuthUser, companyId: string, query: ListSettlementsQuery) {
    await this.assertCompanyAccess(user, companyId, 'orders:read');

    const rows = await this.prisma.settlementItem.findMany({
      where: {
        companyId,
        ...(query.channel ? { channel: query.channel } : {}),
        ...(query.orderId ? { orderId: query.orderId } : {}),
        ...(query.unmatchedOnly ? { orderId: null } : {}),
        ...(query.from || query.to
          ? {
              settledAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ settledAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    let totalGross = new Prisma.Decimal(0);
    let totalCommission = new Prisma.Decimal(0);
    let totalDeduction = new Prisma.Decimal(0);
    let totalNet = new Prisma.Decimal(0);
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const r of rows) {
      totalGross = totalGross.plus(r.grossAmount);
      totalCommission = totalCommission.plus(r.commissionAmount);
      totalDeduction = totalDeduction.plus(r.deductionAmount);
      totalNet = totalNet.plus(r.netAmount);
      if (r.orderId) matchedCount++;
      else unmatchedCount++;
    }

    return {
      data: {
        items: rows.map((r) => ({
          id: r.id,
          companyId: r.companyId,
          channel: r.channel,
          channelAccountId: r.channelAccountId,
          externalSettlementId: r.externalSettlementId,
          externalOrderNo: r.externalOrderNo,
          orderId: r.orderId,
          transactionType: r.transactionType,
          grossAmount: r.grossAmount.toFixed(2),
          commissionAmount: r.commissionAmount.toFixed(2),
          deductionAmount: r.deductionAmount.toFixed(2),
          netAmount: r.netAmount.toFixed(2),
          currency: r.currency,
          settledAt: r.settledAt.toISOString(),
        })),
        summary: {
          count: rows.length,
          matchedCount,
          unmatchedCount,
          totalGross: totalGross.toFixed(2),
          totalCommission: totalCommission.toFixed(2),
          totalDeduction: totalDeduction.toFixed(2),
          totalNet: totalNet.toFixed(2),
        },
      },
    };
  }

  async reconcile(
    user: AuthUser,
    companyId: string,
    query: ReconciliationQuery,
  ) {
    await this.assertCompanyAccess(user, companyId, 'orders:read');

    const channelFilter = query.channel
      ? query.channel
      : { in: ['trendyol', 'hepsiburada'] };

    const dateFilter =
      query.from || query.to
        ? {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          }
        : undefined;

    const orders = await this.prisma.order.findMany({
      where: {
        companyId,
        channel: channelFilter,
        status: { notIn: ['cancelled', 'unsupplied'] },
        ...(dateFilter ? { orderedAt: dateFilter } : {}),
      },
      select: {
        id: true,
        channel: true,
        externalOrderNo: true,
        status: true,
        total: true,
        channelDiscountTotal: true,
        currency: true,
        orderedAt: true,
      },
      orderBy: { orderedAt: 'desc' },
      take: 500,
    });

    const orderIds = orders.map((o) => o.id);
    const settlements = await this.prisma.settlementItem.findMany({
      where: {
        companyId,
        channel: channelFilter,
        OR: [
          ...(orderIds.length ? [{ orderId: { in: orderIds } }] : []),
          {
            orderId: null,
            ...(dateFilter ? { settledAt: dateFilter } : {}),
          },
        ],
      },
      select: {
        id: true,
        orderId: true,
        channel: true,
        externalSettlementId: true,
        externalOrderNo: true,
        transactionType: true,
        grossAmount: true,
        commissionAmount: true,
        deductionAmount: true,
        netAmount: true,
        currency: true,
        settledAt: true,
      },
      orderBy: { settledAt: 'desc' },
    });

    const fullReport = reconcileSettlements(orders, settlements);

    let filteredRows = fullReport.rows;
    if (query.status) {
      filteredRows = filteredRows.filter((r) => r.status === query.status);
    }
    if (query.onlyDiscrepancies) {
      filteredRows = filteredRows.filter((r) => r.status !== 'matched');
    }

    return {
      data: {
        rows: filteredRows,
        unmatchedSettlements: fullReport.unmatchedSettlements,
        summary: fullReport.summary,
      },
    };
  }

  private async ingestNormalized(
    user: AuthUser,
    companyId: string,
    channel: SettlementChannel,
    channelAccountId: string | null,
    items: NormalizedSettlementItem[],
  ) {
    const tenantId = TenantContext.requireTenantId();

    return this.prisma.$transaction(async (tx) => {
      const orderNos = Array.from(
        new Set(
          items
            .map((i) => i.externalOrderNo)
            .filter((no): no is string => Boolean(no)),
        ),
      );

      const orders = orderNos.length
        ? await tx.order.findMany({
            where: {
              companyId,
              channel,
              externalOrderNo: { in: orderNos },
            },
            select: { id: true, externalOrderNo: true },
          })
        : [];

      const orderIdByNo = new Map(
        orders
          .filter((o): o is { id: string; externalOrderNo: string } =>
            Boolean(o.externalOrderNo),
          )
          .map((o) => [o.externalOrderNo, o.id]),
      );

      let matchedOrders = 0;
      let unmatchedItems = 0;

      for (const item of items) {
        if (!item.externalSettlementId) continue;
        const orderId = item.externalOrderNo
          ? (orderIdByNo.get(item.externalOrderNo) ?? null)
          : null;
        if (orderId) matchedOrders++;
        else unmatchedItems++;

        await tx.settlementItem.upsert({
          where: {
            tenantId_channel_externalSettlementId: {
              tenantId,
              channel,
              externalSettlementId: item.externalSettlementId,
            },
          },
          create: {
            tenantId,
            companyId,
            channel,
            channelAccountId,
            externalSettlementId: item.externalSettlementId,
            externalOrderNo: item.externalOrderNo,
            orderId,
            transactionType: item.transactionType,
            grossAmount: new Prisma.Decimal(item.grossAmount),
            commissionAmount: new Prisma.Decimal(item.commissionAmount),
            deductionAmount: new Prisma.Decimal(item.deductionAmount),
            netAmount: new Prisma.Decimal(item.netAmount),
            currency: item.currency,
            settledAt: item.settledAt,
          },
          update: {
            orderId,
            externalOrderNo: item.externalOrderNo,
            transactionType: item.transactionType,
            grossAmount: new Prisma.Decimal(item.grossAmount),
            commissionAmount: new Prisma.Decimal(item.commissionAmount),
            deductionAmount: new Prisma.Decimal(item.deductionAmount),
            netAmount: new Prisma.Decimal(item.netAmount),
            settledAt: item.settledAt,
          },
        });
      }

      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: 'SettlementBatch',
          entityId: companyId,
          actorUserId: user.sub,
          after: {
            channel,
            processed: items.length,
            matchedOrders,
            unmatchedItems,
          },
        },
        tx,
      );

      return {
        data: {
          channel,
          processed: items.length,
          matchedOrders,
          unmatchedItems,
        },
      };
    });
  }
}
