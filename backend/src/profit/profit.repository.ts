import { Injectable } from '@nestjs/common';
import { money } from '../catalog/pricing.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';

const ACTIVE = { deletedAt: null };

export const PROFILE_FIELDS = {
  id: true,
  companyId: true,
  channel: true,
  currency: true,
  validFrom: true,
  commissionPct: true,
  paymentCommissionPct: true,
  transactionFee: true,
  lowAmountThreshold: true,
  lowAmountSurcharge: true,
  returnRatePct: true,
  returnShippingFee: true,
  penaltyRatePct: true,
  penaltyFee: true,
  packagingFee: true,
  storageFee: true,
  adShare: true,
  createdAt: true,
  updatedAt: true,
  shippingBrackets: {
    select: { id: true, maxDesi: true, amount: true },
    orderBy: [{ maxDesi: 'asc' as const }, { id: 'asc' as const }],
  },
} satisfies Prisma.CostProfileSelect;

export type CostProfileRow = Prisma.CostProfileGetPayload<{
  select: typeof PROFILE_FIELDS;
}>;

export const COMMISSION_FIELDS = {
  id: true,
  channel: true,
  categoryId: true,
  rate: true,
  validFrom: true,
  validTo: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CategoryCommissionSelect;

export type CategoryCommissionRow = Prisma.CategoryCommissionGetPayload<{
  select: typeof COMMISSION_FIELDS;
}>;

export const OVERRIDE_FIELDS = {
  id: true,
  companyId: true,
  variantId: true,
  channel: true,
  currency: true,
  commissionPct: true,
  paymentCommissionPct: true,
  transactionFee: true,
  shipping: true,
  lowAmountSurcharge: true,
  expectedReturn: true,
  expectedPenalty: true,
  packaging: true,
  storage: true,
  adShare: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ListingCostOverrideSelect;

export type ListingOverrideRow = Prisma.ListingCostOverrideGetPayload<{
  select: typeof OVERRIDE_FIELDS;
}>;

const optMoney = (v: Prisma.Decimal | null) => (v === null ? null : money(v));

export function toCostProfile(row: CostProfileRow) {
  return {
    id: row.id,
    companyId: row.companyId,
    channel: row.channel,
    currency: row.currency,
    validFrom: row.validFrom,
    commissionPct: money(row.commissionPct),
    paymentCommissionPct: money(row.paymentCommissionPct),
    transactionFee: money(row.transactionFee),
    lowAmountThreshold: money(row.lowAmountThreshold),
    lowAmountSurcharge: money(row.lowAmountSurcharge),
    returnRatePct: money(row.returnRatePct),
    returnShippingFee: optMoney(row.returnShippingFee),
    penaltyRatePct: money(row.penaltyRatePct),
    penaltyFee: money(row.penaltyFee),
    packagingFee: money(row.packagingFee),
    storageFee: money(row.storageFee),
    adShare: money(row.adShare),
    shippingBrackets: row.shippingBrackets.map((b) => ({
      id: b.id,
      maxDesi: money(b.maxDesi),
      amount: money(b.amount),
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toCategoryCommission(row: CategoryCommissionRow) {
  return {
    id: row.id,
    channel: row.channel,
    categoryId: row.categoryId,
    rate: money(row.rate),
    validFrom: row.validFrom,
    validTo: row.validTo,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toListingOverride(row: ListingOverrideRow) {
  return {
    id: row.id,
    companyId: row.companyId,
    variantId: row.variantId,
    channel: row.channel,
    currency: row.currency,
    commissionPct: optMoney(row.commissionPct),
    paymentCommissionPct: optMoney(row.paymentCommissionPct),
    transactionFee: optMoney(row.transactionFee),
    shipping: optMoney(row.shipping),
    lowAmountSurcharge: optMoney(row.lowAmountSurcharge),
    expectedReturn: optMoney(row.expectedReturn),
    expectedPenalty: optMoney(row.expectedPenalty),
    packaging: optMoney(row.packaging),
    storage: optMoney(row.storage),
    adShare: optMoney(row.adShare),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class ProfitRepository {
  constructor(@InjectPrisma() readonly prisma: TenantPrismaClient) {}

  // ---- CostProfile ----

  listProfiles(
    filter: { companyIds?: string[]; channel?: string },
    db: PrismaTx = this.prisma,
  ) {
    return db.costProfile.findMany({
      where: {
        ...ACTIVE,
        ...(filter.companyIds ? { companyId: { in: filter.companyIds } } : {}),
        ...(filter.channel ? { channel: filter.channel } : {}),
      },
      select: PROFILE_FIELDS,
      orderBy: [{ channel: 'asc' }, { validFrom: 'desc' }, { id: 'asc' }],
    });
  }

  findProfile(id: string, db: PrismaTx = this.prisma) {
    return db.costProfile.findFirst({
      where: { id, ...ACTIVE },
      select: PROFILE_FIELDS,
    });
  }

  findEffectiveProfile(
    companyId: string,
    channel: string,
    asOf: Date,
    db: PrismaTx = this.prisma,
  ) {
    return db.costProfile.findFirst({
      where: {
        companyId,
        channel,
        ...ACTIVE,
        validFrom: { lte: asOf },
      },
      select: PROFILE_FIELDS,
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
    });
  }

  /** Every active version, newest first: the report picks per order date in memory. */
  listProfileVersions(companyId: string, channel: string) {
    return this.prisma.costProfile.findMany({
      where: { companyId, channel, ...ACTIVE },
      select: PROFILE_FIELDS,
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
    });
  }

  async createProfile(
    tx: PrismaTx,
    data: Omit<Prisma.CostProfileUncheckedCreateInput, 'tenantId' | 'shippingBrackets'>,
    brackets: { maxDesi: string; amount: string }[],
  ): Promise<CostProfileRow> {
    const tenantId = TenantContext.requireTenantId();
    const { id } = await tx.costProfile.create({
      data: { ...data, tenantId },
      select: { id: true },
    });
    if (brackets.length > 0) {
      await tx.shippingBracket.createMany({
        data: brackets.map((b) => ({
          tenantId,
          profileId: id,
          maxDesi: b.maxDesi,
          amount: b.amount,
        })),
      });
    }
    return (await this.findProfile(id, tx)) as CostProfileRow;
  }

  async updateProfile(
    tx: PrismaTx,
    id: string,
    data: Prisma.CostProfileUncheckedUpdateInput,
    brackets?: { maxDesi: string; amount: string }[],
  ): Promise<CostProfileRow> {
    if (Object.keys(data).length > 0 || brackets !== undefined) {
      await tx.costProfile.update({
        where: { id },
        data: { ...data, updatedAt: new Date() },
        select: { id: true },
      });
    }
    if (brackets !== undefined) {
      const tenantId = TenantContext.requireTenantId();
      await tx.shippingBracket.deleteMany({ where: { profileId: id } });
      if (brackets.length > 0) {
        await tx.shippingBracket.createMany({
          data: brackets.map((b) => ({
            tenantId,
            profileId: id,
            maxDesi: b.maxDesi,
            amount: b.amount,
          })),
        });
      }
    }
    return (await this.findProfile(id, tx)) as CostProfileRow;
  }

  softDeleteProfile(tx: PrismaTx, id: string) {
    return tx.costProfile.update({
      where: { id },
      data: { deletedAt: new Date() },
      select: { id: true },
    });
  }

  // ---- CategoryCommission ----

  listCommissions(
    filter: { channel?: string; categoryId?: string },
    db: PrismaTx = this.prisma,
  ) {
    return db.categoryCommission.findMany({
      where: {
        ...ACTIVE,
        ...(filter.channel ? { channel: filter.channel } : {}),
        ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
      },
      select: COMMISSION_FIELDS,
      orderBy: [{ channel: 'asc' }, { validFrom: 'desc' }, { id: 'asc' }],
    });
  }

  findCommission(id: string, db: PrismaTx = this.prisma) {
    return db.categoryCommission.findFirst({
      where: { id, ...ACTIVE },
      select: COMMISSION_FIELDS,
    });
  }

  /** Every active version, newest first: the report picks per order date in memory. */
  listCommissionVersions(channel: string, categoryId: string) {
    return this.prisma.categoryCommission.findMany({
      where: { channel, categoryId, ...ACTIVE },
      select: COMMISSION_FIELDS,
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
    });
  }

  findEffectiveCommission(
    channel: string,
    categoryId: string,
    asOf: Date,
    db: PrismaTx = this.prisma,
  ) {
    return db.categoryCommission.findFirst({
      where: {
        channel,
        categoryId,
        ...ACTIVE,
        validFrom: { lte: asOf },
        OR: [{ validTo: null }, { validTo: { gt: asOf } }],
      },
      select: COMMISSION_FIELDS,
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
    });
  }

  createCommission(
    tx: PrismaTx,
    data: Omit<Prisma.CategoryCommissionUncheckedCreateInput, 'tenantId'>,
  ) {
    return tx.categoryCommission.create({
      data: { ...data, tenantId: TenantContext.requireTenantId() },
      select: COMMISSION_FIELDS,
    });
  }

  updateCommission(
    tx: PrismaTx,
    id: string,
    data: Prisma.CategoryCommissionUncheckedUpdateInput,
  ) {
    return tx.categoryCommission.update({
      where: { id },
      data,
      select: COMMISSION_FIELDS,
    });
  }

  // ---- ListingCostOverride ----

  listOverrides(
    filter: { companyIds?: string[]; variantId?: string; channel?: string },
    db: PrismaTx = this.prisma,
  ) {
    return db.listingCostOverride.findMany({
      where: {
        ...ACTIVE,
        ...(filter.companyIds ? { companyId: { in: filter.companyIds } } : {}),
        ...(filter.variantId ? { variantId: filter.variantId } : {}),
        ...(filter.channel ? { channel: filter.channel } : {}),
      },
      select: OVERRIDE_FIELDS,
      orderBy: [{ channel: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
    });
  }

  findOverride(id: string, db: PrismaTx = this.prisma) {
    return db.listingCostOverride.findFirst({
      where: { id, ...ACTIVE },
      select: OVERRIDE_FIELDS,
    });
  }

  findActiveOverride(
    variantId: string,
    channel: string,
    db: PrismaTx = this.prisma,
  ) {
    return db.listingCostOverride.findFirst({
      where: { variantId, channel, ...ACTIVE },
      select: OVERRIDE_FIELDS,
    });
  }

  createOverride(
    tx: PrismaTx,
    data: Omit<Prisma.ListingCostOverrideUncheckedCreateInput, 'tenantId'>,
  ) {
    return tx.listingCostOverride.create({
      data: { ...data, tenantId: TenantContext.requireTenantId() },
      select: OVERRIDE_FIELDS,
    });
  }

  updateOverride(
    tx: PrismaTx,
    id: string,
    data: Prisma.ListingCostOverrideUncheckedUpdateInput,
  ) {
    return tx.listingCostOverride.update({
      where: { id },
      data,
      select: OVERRIDE_FIELDS,
    });
  }
}
