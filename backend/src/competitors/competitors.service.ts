import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { computeMetrics, type Snapshot } from './competitor-metrics.js';
import type { AddSnapshotDto, CreateCompetitorDto } from './competitors.dto.js';

export const READ = 'products:read';
/** Tracking a competitor is catalog/pricing work, so a tenant-level product writer manages it. */
export const WRITE = 'products:write';

const MODULE = 'competitors';
const ENTITY = 'Competitor';
/** Readings older than this never change a figure shown on the page. */
const HISTORY_DAYS = 60;
const MAX_COMPETITORS = 200;
const MAX_SNAPSHOTS = 20_000;

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Rakip bulunamadı' });

const view = (c: {
  id: string;
  name: string;
  store: string;
  url: string | null;
  createdAt: Date;
}) => ({
  id: c.id,
  name: c.name,
  store: c.store,
  url: c.url,
  createdAt: c.createdAt,
});

@Injectable()
export class CompetitorsService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async assertWriter(user: AuthUser) {
    if (!(await this.access.hasTenantPermission(user.sub, WRITE)))
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Rakip takibi için yetkiniz yok',
      });
  }

  async list() {
    const competitors = await this.prisma.competitor.findMany({
      where: { deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: MAX_COMPETITORS,
    });
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000);
    const rows = competitors.length
      ? await this.prisma.competitorSnapshot.findMany({
          where: {
            competitorId: { in: competitors.map((c) => c.id) },
            capturedAt: { gte: since },
          },
          select: {
            competitorId: true,
            capturedAt: true,
            price: true,
            stockQty: true,
          },
          orderBy: { capturedAt: 'asc' },
          take: MAX_SNAPSHOTS,
        })
      : [];
    const byCompetitor = new Map<string, Snapshot[]>();
    for (const r of rows) {
      const list = byCompetitor.get(r.competitorId) ?? [];
      list.push({
        capturedAt: r.capturedAt,
        price: r.price === null ? null : Number(r.price),
        stockQty: r.stockQty,
      });
      byCompetitor.set(r.competitorId, list);
    }
    const now = new Date();
    return {
      data: competitors.map((c) => ({
        ...view(c),
        metrics: computeMetrics(byCompetitor.get(c.id) ?? [], now),
      })),
    };
  }

  async create(user: AuthUser, dto: CreateCompetitorDto) {
    await this.assertWriter(user);
    const tenantId = TenantContext.requireTenantId();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.competitor.create({
        data: {
          tenantId,
          name: dto.name.trim(),
          store: dto.store.trim(),
          url: dto.url ?? null,
          createdBy: user.sub,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: created.id,
          after: view(created),
        },
        tx,
      );
      return created;
    });
    return { data: view(row) };
  }

  /** One manual reading. Needs a price or a stock figure; a reading cannot be dated in the future. */
  async addSnapshot(user: AuthUser, id: string, dto: AddSnapshotDto) {
    await this.assertWriter(user);
    if (dto.price === undefined && dto.stockQty === undefined)
      throw new BadRequestException({
        code: 'EMPTY_SNAPSHOT',
        message: 'Fiyat veya stok girin',
      });
    const capturedAt = dto.capturedAt ?? new Date();
    if (capturedAt.getTime() > Date.now() + 60_000)
      throw new BadRequestException({
        code: 'FUTURE_SNAPSHOT',
        message: 'Okuma tarihi gelecekte olamaz',
      });
    const tenantId = TenantContext.requireTenantId();
    await this.prisma.$transaction(async (tx) => {
      const competitor = await tx.competitor.findFirst({
        where: { id, deletedAt: null },
        select: { id: true },
      });
      if (!competitor) throw notFound();
      const snap = await tx.competitorSnapshot.create({
        data: {
          tenantId,
          competitorId: id,
          capturedAt,
          price: dto.price ?? null,
          stockQty: dto.stockQty ?? null,
          createdBy: user.sub,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: 'CompetitorSnapshot',
          entityId: snap.id,
          after: {
            competitorId: id,
            price: dto.price ?? null,
            stockQty: dto.stockQty ?? null,
          },
        },
        tx,
      );
    });
    return this.one(id);
  }

  /** Soft delete: the readings stay as history. */
  async remove(user: AuthUser, id: string) {
    await this.assertWriter(user);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.competitor.findFirst({
        where: { id, deletedAt: null },
      });
      if (!current) throw notFound();
      await tx.competitor.update({
        where: { id },
        data: { deletedAt: new Date(), updatedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'DELETE',
          module: MODULE,
          entityType: ENTITY,
          entityId: id,
          before: view(current),
        },
        tx,
      );
    });
  }

  private async one(id: string) {
    const { data } = await this.list();
    const found = data.find((c) => c.id === id);
    if (!found) throw notFound();
    return { data: found };
  }
}
