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
import { money } from '../catalog/pricing.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { Prisma } from '../generated/prisma/client.js';
import { defaultCostProfile } from './engine/profit-calc.js';
import type {
  CreateCategoryCommissionDto,
  CreateCostProfileDto,
  EffectiveCostProfileQuery,
  ListCategoryCommissionsQuery,
  ListCostProfilesQuery,
  ListListingOverridesQuery,
  ShippingBracketDto,
  UpdateCategoryCommissionDto,
  UpdateCostProfileDto,
  UpsertListingOverrideDto,
} from './profit.dto.js';
import {
  ProfitRepository,
  toCategoryCommission,
  toCostProfile,
  toListingOverride,
} from './profit.repository.js';

const MODULE = 'profit';

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

function assertUniqueBrackets(brackets: ShippingBracketDto[] | undefined) {
  if (!brackets?.length) return;
  const seen = new Set<string>();
  for (const b of brackets) {
    const key = new Prisma.Decimal(b.maxDesi).toFixed(2);
    if (seen.has(key)) {
      throw new UnprocessableEntityException({
        code: 'SHIPPING_BRACKET_DUPLICATE',
        message: 'Aynı desi üst sınırı bir profilde birden fazla kez tanımlanamaz',
      });
    }
    seen.add(key);
  }
}

function assertDateRange(validFrom: Date, validTo: Date | null) {
  if (validTo && validTo.getTime() <= validFrom.getTime()) {
    throw new UnprocessableEntityException({
      code: 'INVALID_DATE_RANGE',
      message: 'Bitiş tarihi başlangıç tarihinden sonra olmalıdır',
    });
  }
}

@Injectable()
export class ProfitService {
  constructor(
    private readonly repository: ProfitRepository,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly products: ProductsService,
    private readonly audit: AuditService,
  ) {}

  private async assertTenantWriter(user: AuthUser) {
    const scope = await this.access.companyScope(user, 'products:write');
    if (scope !== null) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bu işlem için mağaza geneli ürün yazma yetkisi gerekir',
      });
    }
  }

  /** Hides cross-company existence inside the same tenant behind a uniform 404 message. */
  private async assertCompanyAccess(
    user: AuthUser,
    companyId: string,
    permission: string,
    notFoundMessage: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: notFoundMessage,
        });
      }
      throw err;
    }
  }

  private async assertCompanyActive(companyId: string, tx?: PrismaTx) {
    const active = await this.companies.activeByIds([companyId], tx);
    if (active.length === 0) {
      throw new ConflictException({
        code: 'COMPANY_INACTIVE',
        message: 'Pasif firmada işlem yapılamaz',
      });
    }
  }

  private async resolveCompanyFilter(
    user: AuthUser,
    permission: string,
    requestedCompanyId?: string,
  ): Promise<string[] | undefined> {
    const scope = await this.access.companyScope(user, permission);
    if (scope === null) {
      return requestedCompanyId ? [requestedCompanyId] : undefined;
    }
    if (requestedCompanyId) {
      return scope.includes(requestedCompanyId) ? [requestedCompanyId] : [];
    }
    return scope;
  }

  // ---- Cost Profiles ----

  async listProfiles(user: AuthUser, query: ListCostProfilesQuery) {
    const companyIds = await this.resolveCompanyFilter(
      user,
      'products:read',
      query.company_id,
    );
    if (companyIds && companyIds.length === 0) return { data: [] };
    const rows = await this.repository.listProfiles({
      companyIds,
      channel: query.channel,
    });
    return { data: rows.map(toCostProfile) };
  }

  async getEffectiveProfile(user: AuthUser, query: EffectiveCostProfileQuery) {
    await this.companies.get(user, query.company_id);
    await this.access.assertCompanyPermission(
      user,
      query.company_id,
      'products:read',
    );
    const asOf = query.as_of ? new Date(query.as_of) : new Date();
    const row = await this.repository.findEffectiveProfile(
      query.company_id,
      query.channel,
      asOf,
    );
    if (row) {
      return { data: { source: 'profile' as const, profile: toCostProfile(row) } };
    }
    const d = defaultCostProfile();
    return {
      data: {
        source: 'default' as const,
        profile: {
          companyId: query.company_id,
          channel: query.channel,
          currency: 'TRY',
          commissionPct: money(String(d.commissionPct)),
          paymentCommissionPct: money(String(d.paymentCommissionPct)),
          transactionFee: money(String(d.transactionFee)),
          lowAmountThreshold: money(String(d.lowAmountThreshold)),
          lowAmountSurcharge: money(String(d.lowAmountSurcharge)),
          returnRatePct: money(String(d.returnRatePct)),
          returnShippingFee:
            d.returnShippingFee === null
              ? null
              : money(String(d.returnShippingFee)),
          penaltyRatePct: money(String(d.penaltyRatePct)),
          penaltyFee: money(String(d.penaltyFee)),
          packagingFee: money(String(d.packagingFee)),
          storageFee: money(String(d.storageFee)),
          adShare: money(String(d.adShare)),
          shippingBrackets: d.shippingBrackets.map((b) => ({
            maxDesi: money(String(b.maxDesi)),
            amount: money(String(b.amount)),
          })),
        },
      },
    };
  }

  async createProfile(user: AuthUser, dto: CreateCostProfileDto) {
    await this.companies.get(user, dto.companyId);
    await this.access.assertCompanyPermission(
      user,
      dto.companyId,
      'products:write',
    );
    assertUniqueBrackets(dto.shippingBrackets);
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : new Date();
    try {
      const created = await this.repository.prisma.$transaction(async (tx) => {
        await this.assertCompanyActive(dto.companyId, tx);
        const row = await this.repository.createProfile(
          tx,
          {
            companyId: dto.companyId,
            channel: dto.channel,
            currency: dto.currency ?? 'TRY',
            validFrom,
            commissionPct: dto.commissionPct,
            paymentCommissionPct: dto.paymentCommissionPct ?? '0',
            transactionFee: dto.transactionFee ?? '0',
            lowAmountThreshold: dto.lowAmountThreshold ?? '0',
            lowAmountSurcharge: dto.lowAmountSurcharge ?? '0',
            returnRatePct: dto.returnRatePct ?? '0',
            returnShippingFee: dto.returnShippingFee ?? null,
            penaltyRatePct: dto.penaltyRatePct ?? '0',
            penaltyFee: dto.penaltyFee ?? '0',
            packagingFee: dto.packagingFee ?? '0',
            storageFee: dto.storageFee ?? '0',
            adShare: dto.adShare ?? '0',
          },
          dto.shippingBrackets ?? [],
        );
        const presented = toCostProfile(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'CostProfile',
            entityId: row.id,
            after: presented,
          },
          tx,
        );
        return presented;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'COST_PROFILE_CONFLICT',
          message:
            'Bu firma, kanal ve geçerlilik tarihi için zaten bir maliyet profili var',
        });
      }
      throw err;
    }
  }

  async updateProfile(user: AuthUser, id: string, dto: UpdateCostProfileDto) {
    assertUniqueBrackets(dto.shippingBrackets);
    try {
      const updated = await this.repository.prisma.$transaction(async (tx) => {
        const existing = await this.repository.findProfile(id, tx);
        if (!existing) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Maliyet profili bulunamadı',
          });
        }
        await this.assertCompanyAccess(
          user,
          existing.companyId,
          'products:write',
          'Maliyet profili bulunamadı',
        );
        await this.assertCompanyActive(existing.companyId, tx);
        const before = toCostProfile(existing);
        const { shippingBrackets, validFrom, ...rest } = dto;
        const data: Prisma.CostProfileUncheckedUpdateInput = {
          ...rest,
          ...(validFrom !== undefined ? { validFrom: new Date(validFrom) } : {}),
        };
        const row = await this.repository.updateProfile(
          tx,
          id,
          data,
          shippingBrackets,
        );
        const after = toCostProfile(row);
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'CostProfile',
            entityId: id,
            before,
            after,
          },
          tx,
        );
        return after;
      });
      return { data: updated };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'COST_PROFILE_CONFLICT',
          message:
            'Bu firma, kanal ve geçerlilik tarihi için zaten bir maliyet profili var',
        });
      }
      throw err;
    }
  }

  async deleteProfile(user: AuthUser, id: string): Promise<void> {
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findProfile(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Maliyet profili bulunamadı',
        });
      }
      await this.assertCompanyAccess(
        user,
        existing.companyId,
        'products:write',
        'Maliyet profili bulunamadı',
      );
      await this.assertCompanyActive(existing.companyId, tx);
      await this.repository.softDeleteProfile(tx, id);
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'CostProfile',
          entityId: id,
          before: toCostProfile(existing),
        },
        tx,
      );
    });
  }

  // ---- Category Commissions ----

  async listCommissions(query: ListCategoryCommissionsQuery) {
    const rows = await this.repository.listCommissions({
      channel: query.channel,
      categoryId: query.category_id,
    });
    return { data: rows.map(toCategoryCommission) };
  }

  async createCommission(user: AuthUser, dto: CreateCategoryCommissionDto) {
    await this.assertTenantWriter(user);
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : new Date();
    const validTo = dto.validTo ? new Date(dto.validTo) : null;
    assertDateRange(validFrom, validTo);
    const exists = await this.products.hasActiveCategory(dto.categoryId);
    if (!exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Kategori bulunamadı',
      });
    }
    try {
      const created = await this.repository.prisma.$transaction(async (tx) => {
        const row = await this.repository.createCommission(tx, {
          channel: dto.channel,
          categoryId: dto.categoryId,
          rate: dto.rate,
          validFrom,
          validTo,
        });
        const presented = toCategoryCommission(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'CategoryCommission',
            entityId: row.id,
            after: presented,
          },
          tx,
        );
        return presented;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'CATEGORY_COMMISSION_CONFLICT',
          message:
            'Bu kanal, kategori ve geçerlilik tarihi için zaten bir komisyon kaydı var',
        });
      }
      throw err;
    }
  }

  async updateCommission(
    user: AuthUser,
    id: string,
    dto: UpdateCategoryCommissionDto,
  ) {
    await this.assertTenantWriter(user);
    try {
      const updated = await this.repository.prisma.$transaction(async (tx) => {
        const existing = await this.repository.findCommission(id, tx);
        if (!existing) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Kategori komisyonu bulunamadı',
          });
        }
        const nextFrom =
          dto.validFrom !== undefined
            ? new Date(dto.validFrom)
            : existing.validFrom;
        const nextTo =
          dto.validTo !== undefined
            ? dto.validTo === null
              ? null
              : new Date(dto.validTo)
            : existing.validTo;
        assertDateRange(nextFrom, nextTo);
        const before = toCategoryCommission(existing);
        const row = await this.repository.updateCommission(tx, id, {
          ...(dto.rate !== undefined ? { rate: dto.rate } : {}),
          ...(dto.validFrom !== undefined ? { validFrom: nextFrom } : {}),
          ...(dto.validTo !== undefined ? { validTo: nextTo } : {}),
        });
        const after = toCategoryCommission(row);
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: 'CategoryCommission',
            entityId: id,
            before,
            after,
          },
          tx,
        );
        return after;
      });
      return { data: updated };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          code: 'CATEGORY_COMMISSION_CONFLICT',
          message:
            'Bu kanal, kategori ve geçerlilik tarihi için zaten bir komisyon kaydı var',
        });
      }
      throw err;
    }
  }

  async deleteCommission(user: AuthUser, id: string): Promise<void> {
    await this.assertTenantWriter(user);
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findCommission(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kategori komisyonu bulunamadı',
        });
      }
      await this.repository.updateCommission(tx, id, { deletedAt: new Date() });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'CategoryCommission',
          entityId: id,
          before: toCategoryCommission(existing),
        },
        tx,
      );
    });
  }

  // ---- Listing Cost Overrides ----

  async listOverrides(user: AuthUser, query: ListListingOverridesQuery) {
    const companyIds = await this.resolveCompanyFilter(
      user,
      'products:read',
      query.company_id,
    );
    if (companyIds && companyIds.length === 0) return { data: [] };
    const rows = await this.repository.listOverrides({
      companyIds,
      variantId: query.variant_id,
      channel: query.channel,
    });
    return { data: rows.map(toListingOverride) };
  }

  async upsertOverride(user: AuthUser, dto: UpsertListingOverrideDto) {
    const variant = await this.products.findActiveVariantRef(dto.variantId);
    if (!variant) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Varyant bulunamadı',
      });
    }
    await this.assertCompanyAccess(
      user,
      variant.companyId,
      'products:write',
      'Varyant bulunamadı',
    );
    const { variantId, channel, currency, ...fields } = dto;
    const run = () =>
      this.repository.prisma.$transaction(async (tx) => {
        await this.assertCompanyActive(variant.companyId, tx);
        const existing = await this.repository.findActiveOverride(
          variantId,
          channel,
          tx,
        );
        if (existing) {
          const before = toListingOverride(existing);
          const row = await this.repository.updateOverride(tx, existing.id, {
            ...(currency !== undefined ? { currency } : {}),
            ...fields,
          });
          const after = toListingOverride(row);
          await this.audit.record(
            {
              action: 'UPDATE',
              module: MODULE,
              entityType: 'ListingCostOverride',
              entityId: row.id,
              before,
              after,
            },
            tx,
          );
          return after;
        }
        const row = await this.repository.createOverride(tx, {
          companyId: variant.companyId,
          variantId,
          channel,
          currency: currency ?? 'TRY',
          ...fields,
        });
        const after = toListingOverride(row);
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'ListingCostOverride',
            entityId: row.id,
            after,
          },
          tx,
        );
        return after;
      });
    try {
      return { data: await run() };
    } catch (err) {
      // Idempotent retry when two concurrent PUTs race on the active unique index.
      if (isUniqueViolation(err)) {
        return { data: await run() };
      }
      throw err;
    }
  }

  async deleteOverride(user: AuthUser, id: string): Promise<void> {
    await this.repository.prisma.$transaction(async (tx) => {
      const existing = await this.repository.findOverride(id, tx);
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Listeleme gider özelleştirmesi bulunamadı',
        });
      }
      await this.assertCompanyAccess(
        user,
        existing.companyId,
        'products:write',
        'Listeleme gider özelleştirmesi bulunamadı',
      );
      await this.assertCompanyActive(existing.companyId, tx);
      await this.repository.updateOverride(tx, id, { deletedAt: new Date() });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: 'ListingCostOverride',
          entityId: id,
          before: toListingOverride(existing),
        },
        tx,
      );
    });
  }
}
