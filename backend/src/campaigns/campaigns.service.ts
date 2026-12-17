import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  calculateCampaignAmount,
  rangesOverlap,
  type DiscountType,
} from './campaign-price.engine.js';
import type { CreateCampaignDto, ListCampaignsQuery } from './campaigns.dto.js';

const MODULE = 'campaigns';

@Injectable()
export class CampaignsService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async create(user: AuthUser, companyId: string, dto: CreateCampaignDto) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (
      Number.isNaN(startsAt.getTime()) ||
      Number.isNaN(endsAt.getTime()) ||
      endsAt.getTime() <= startsAt.getTime()
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_DATE_RANGE',
        message: 'Bitiş tarihi başlangıç tarihinden sonra olmalıdır',
      });
    }

    const tenantId = TenantContext.requireTenantId();
    const channel = dto.channel.trim().toLowerCase();

    return this.prisma.$transaction(async (tx) => {
      const variants = await tx.productVariant.findMany({
        where: {
          id: { in: dto.variantIds },
          companyId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (variants.length !== dto.variantIds.length) {
        throw new NotFoundException({
          code: 'VARIANT_NOT_FOUND',
          message: 'Seçilen varyantlardan biri veya daha fazlası bu firmada bulunamadı',
        });
      }

      const prices = await tx.variantPrice.findMany({
        where: {
          variantId: { in: dto.variantIds },
          channel,
          deletedAt: null,
        },
        select: { variantId: true, amount: true, currency: true },
      });
      const priceByVariant = new Map(prices.map((p) => [p.variantId, p]));
      for (const variantId of dto.variantIds) {
        if (!priceByVariant.has(variantId)) {
          throw new UnprocessableEntityException({
            code: 'VARIANT_PRICE_MISSING',
            message: `Seçilen varyantın "${channel}" kanalında aktif fiyatı bulunamadı`,
          });
        }
      }

      // Overlap guard: no scheduled/active campaign on the same (variant, channel) with overlapping dates.
      const existingItems = await tx.campaignItem.findMany({
        where: {
          variantId: { in: dto.variantIds },
          campaign: {
            channel,
            status: { in: ['scheduled', 'active'] },
          },
        },
        select: {
          variantId: true,
          campaign: {
            select: { id: true, name: true, startsAt: true, endsAt: true },
          },
        },
      });

      for (const item of existingItems) {
        if (
          rangesOverlap(
            startsAt,
            endsAt,
            item.campaign.startsAt,
            item.campaign.endsAt,
          )
        ) {
          throw new ConflictException({
            code: 'CAMPAIGN_OVERLAP',
            message: `Aynı kanal ve tarih aralığında çakışan bir kampanya mevcut (${item.campaign.name})`,
          });
        }
      }

      const itemRows = dto.variantIds.map((variantId) => {
        const current = priceByVariant.get(variantId)!;
        const campaignAmount = calculateCampaignAmount(
          current.amount,
          dto.discountType,
          dto.discountValue,
        );
        return {
          tenantId,
          variantId,
          originalAmount: current.amount,
          campaignAmount,
          currency: current.currency,
        };
      });

      const created = await tx.campaign.create({
        data: {
          tenantId,
          companyId,
          name: dto.name.trim(),
          channel,
          status: 'scheduled',
          discountType: dto.discountType,
          discountValue: new Prisma.Decimal(dto.discountValue),
          startsAt,
          endsAt,
          createdBy: user.sub,
          items: {
            create: itemRows.map((row) => ({
              variantId: row.variantId,
              originalAmount: row.originalAmount,
              campaignAmount: row.campaignAmount,
              currency: row.currency,
            })),
          },
        },
        include: { items: true },
      });

      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: 'Campaign',
          entityId: created.id,
          actorUserId: user.sub,
          after: {
            companyId,
            channel,
            discountType: dto.discountType,
            discountValue: dto.discountValue,
            itemCount: created.items.length,
          },
        },
        tx,
      );

      return { data: this.serializeCampaign(created) };
    });
  }

  async list(user: AuthUser, companyId: string, query: ListCampaignsQuery) {
    await this.access.assertCompanyPermission(user, companyId, 'products:read');

    const rows = await this.prisma.campaign.findMany({
      where: {
        companyId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.channel ? { channel: query.channel } : {}),
      },
      include: { items: true },
      orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
    });

    return { data: rows.map((r) => this.serializeCampaign(r)) };
  }

  async getById(user: AuthUser, id: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanya bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      campaign.companyId,
      'products:read',
    );
    return { data: this.serializeCampaign(campaign) };
  }

  /** For other modules (CMP-02): campaigns of a company that spend can be linked to. */
  linkTargets(companyId: string) {
    return this.prisma.campaign.findMany({
      where: { companyId, status: { not: 'cancelled' } },
      select: {
        id: true,
        name: true,
        channel: true,
        startsAt: true,
        endsAt: true,
      },
    });
  }

  /**
   * For other modules (CMP-03): campaigns that have started (active or ended) with their
   * items, newest first; one campaign when `campaignId` is given. Read-only, no permission
   * check: the caller has already checked the company permission.
   */
  adviceSources(companyId: string, campaignId: string | undefined, limit: number) {
    return this.prisma.campaign.findMany({
      where: {
        companyId,
        ...(campaignId ? { id: campaignId } : {}),
        status: { in: ['active', 'ended'] },
      },
      select: {
        id: true,
        name: true,
        channel: true,
        startsAt: true,
        endsAt: true,
        items: {
          select: {
            variantId: true,
            originalAmount: true,
            campaignAmount: true,
            currency: true,
          },
        },
      },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      take: limit,
    });
  }

  /** For other modules' lists (CMP-02): campaign id to name. */
  async namesByIds(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.campaign.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async activate(user: AuthUser, id: string) {
    const existing = await this.prisma.campaign.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanya bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      existing.companyId,
      'products:write',
    );

    const updated = await this.prisma.$transaction((tx) =>
      this.activateInTx(tx, id, user.sub, new Date()),
    );
    return { data: this.serializeCampaign(updated) };
  }

  async revert(user: AuthUser, id: string) {
    const existing = await this.prisma.campaign.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanya bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      existing.companyId,
      'products:write',
    );

    const updated = await this.prisma.$transaction((tx) =>
      this.revertInTx(tx, id, user.sub, new Date()),
    );
    return { data: this.serializeCampaign(updated) };
  }

  /**
   * Reconciles scheduled & active campaigns for a company at `asOf`:
   * 1. Auto-reverts expired `active` campaigns (`endsAt <= asOf`).
   * 2. Auto-activates due `scheduled` campaigns (`startsAt <= asOf && endsAt > asOf`).
   */
  async reconcile(user: AuthUser, companyId: string, asOf = new Date()) {
    await this.access.assertCompanyPermission(user, companyId, 'products:write');

    const revertedIds: string[] = [];
    const activatedIds: string[] = [];

    const expired = await this.prisma.campaign.findMany({
      where: {
        companyId,
        status: 'active',
        endsAt: { lte: asOf },
      },
      select: { id: true },
    });
    for (const c of expired) {
      await this.prisma.$transaction((tx) =>
        this.revertInTx(tx, c.id, user.sub, asOf),
      );
      revertedIds.push(c.id);
    }

    const due = await this.prisma.campaign.findMany({
      where: {
        companyId,
        status: 'scheduled',
        startsAt: { lte: asOf },
        endsAt: { gt: asOf },
      },
      select: { id: true },
    });
    for (const c of due) {
      await this.prisma.$transaction((tx) =>
        this.activateInTx(tx, c.id, user.sub, asOf),
      );
      activatedIds.push(c.id);
    }

    return { data: { asOf: asOf.toISOString(), activatedIds, revertedIds } };
  }

  private async activateInTx(
    tx: PrismaTx,
    id: string,
    actorUserId: string,
    now: Date,
  ) {
    const claimed = await tx.campaign.updateMany({
      where: { id, status: 'scheduled' },
      data: { status: 'active', activatedAt: now },
    });
    if (claimed.count === 0) {
      throw new ConflictException({
        code: 'CAMPAIGN_STATE_CONFLICT',
        message: 'Yalnızca planlanmış (scheduled) kampanyalar aktifleştirilebilir',
      });
    }

    const campaign = await tx.campaign.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });

    for (const item of campaign.items) {
      const price = await tx.variantPrice.findFirst({
        where: {
          variantId: item.variantId,
          channel: campaign.channel,
          deletedAt: null,
        },
      });
      if (!price) {
        throw new UnprocessableEntityException({
          code: 'VARIANT_PRICE_MISSING',
          message: `Varyantın "${campaign.channel}" kanal fiyatı bulunamadığı için kampanya başlatılamadı`,
        });
      }

      const freshOriginal = price.amount;
      const freshCampaignAmount = calculateCampaignAmount(
        freshOriginal,
        campaign.discountType as DiscountType,
        campaign.discountValue,
      );

      await tx.variantPrice.update({
        where: { id: price.id },
        data: { amount: freshCampaignAmount },
      });

      await tx.campaignItem.update({
        where: { id: item.id },
        data: {
          originalAmount: freshOriginal,
          campaignAmount: freshCampaignAmount,
          applied: true,
          reverted: false,
        },
      });
    }

    const updated = await tx.campaign.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });

    await this.audit.record(
      {
        action: 'UPDATE',
        module: MODULE,
        entityType: 'Campaign',
        entityId: id,
        actorUserId,
        before: { status: 'scheduled' },
        after: { status: 'active', activatedAt: now.toISOString() },
      },
      tx,
    );

    return updated;
  }

  private async revertInTx(
    tx: PrismaTx,
    id: string,
    actorUserId: string,
    now: Date,
  ) {
    const current = await tx.campaign.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanya bulunamadı',
      });
    }

    if (current.status === 'scheduled') {
      const cancelled = await tx.campaign.updateMany({
        where: { id, status: 'scheduled' },
        data: { status: 'cancelled', endedAt: now },
      });
      if (cancelled.count === 0) {
        throw new ConflictException({
          code: 'CAMPAIGN_STATE_CONFLICT',
          message: 'Kampanya durumu eşzamanlı değişti',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'Campaign',
          entityId: id,
          actorUserId,
          before: { status: 'scheduled' },
          after: { status: 'cancelled', endedAt: now.toISOString() },
        },
        tx,
      );
      return tx.campaign.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
    }

    if (current.status !== 'active') {
      throw new ConflictException({
        code: 'CAMPAIGN_STATE_CONFLICT',
        message: 'Kampanya zaten sonlandırılmış veya iptal edilmiş',
      });
    }

    const claimed = await tx.campaign.updateMany({
      where: { id, status: 'active' },
      data: { status: 'ended', endedAt: now },
    });
    if (claimed.count === 0) {
      throw new ConflictException({
        code: 'CAMPAIGN_STATE_CONFLICT',
        message: 'Kampanya zaten sonlandırılmış',
      });
    }

    for (const item of current.items) {
      if (!item.applied || item.reverted) continue;
      const price = await tx.variantPrice.findFirst({
        where: {
          variantId: item.variantId,
          channel: current.channel,
          deletedAt: null,
        },
      });
      if (price) {
        await tx.variantPrice.update({
          where: { id: price.id },
          data: { amount: item.originalAmount },
        });
      }
      await tx.campaignItem.update({
        where: { id: item.id },
        data: { reverted: true },
      });
    }

    const updated = await tx.campaign.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });

    await this.audit.record(
      {
        action: 'UPDATE',
        module: MODULE,
        entityType: 'Campaign',
        entityId: id,
        actorUserId,
        before: { status: 'active' },
        after: { status: 'ended', endedAt: now.toISOString() },
      },
      tx,
    );

    return updated;
  }

  private serializeCampaign(c: {
    id: string;
    companyId: string;
    name: string;
    channel: string;
    status: string;
    discountType: string;
    discountValue: Prisma.Decimal;
    startsAt: Date;
    endsAt: Date;
    activatedAt: Date | null;
    endedAt: Date | null;
    createdAt: Date;
    items: Array<{
      id: string;
      variantId: string;
      originalAmount: Prisma.Decimal;
      campaignAmount: Prisma.Decimal;
      currency: string;
      applied: boolean;
      reverted: boolean;
    }>;
  }) {
    return {
      id: c.id,
      companyId: c.companyId,
      name: c.name,
      channel: c.channel,
      status: c.status,
      discountType: c.discountType,
      discountValue: c.discountValue.toFixed(2),
      startsAt: c.startsAt.toISOString(),
      endsAt: c.endsAt.toISOString(),
      activatedAt: c.activatedAt?.toISOString() ?? null,
      endedAt: c.endedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      items: c.items.map((i) => ({
        id: i.id,
        variantId: i.variantId,
        originalAmount: i.originalAmount.toFixed(2),
        campaignAmount: i.campaignAmount.toFixed(2),
        currency: i.currency,
        applied: i.applied,
        reverted: i.reverted,
      })),
    };
  }
}
