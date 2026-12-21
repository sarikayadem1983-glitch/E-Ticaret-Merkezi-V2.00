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
import type { CreateLedgerEntryDto } from './ledger.dto.js';
import {
  checkLedgerLine,
  type LedgerCategory,
  type LedgerType,
} from './ledger-rules.js';

/** The page lives under e-Fatura / Ön Muhasebe, so the same permission opens and edits it. */
export const MANAGE = 'einvoice:manage';

const MODULE = 'ledger';
const ENTITY = 'LedgerEntry';
const LIST_LIMIT = 200;
const MAX_ENTRIES = 20_000;

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Kayıt bulunamadı' });

const day = (d: Date) => d.toISOString().slice(0, 10);

const view = (e: {
  id: string;
  entryDate: Date;
  description: string;
  type: string;
  category: string;
  orderRef: string | null;
  amount: { toString(): string };
  createdAt: Date;
}) => ({
  id: e.id,
  entryDate: day(e.entryDate),
  description: e.description,
  type: e.type as LedgerType,
  category: e.category as LedgerCategory,
  orderRef: e.orderRef,
  amount: Number(e.amount.toString()),
  createdAt: e.createdAt,
});

@Injectable()
export class LedgerService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async assertManager(user: AuthUser) {
    if (!(await this.access.hasTenantPermission(user.sub, MANAGE)))
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Gelir/gider kaydı için yetkiniz yok',
      });
  }

  /** Newest first. `returnShippingTotal` covers ALL active return-shipping expenses, not just the listed window. */
  async list() {
    const [rows, sum] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: { deletedAt: null },
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        take: LIST_LIMIT,
      }),
      this.prisma.ledgerEntry.aggregate({
        where: {
          deletedAt: null,
          category: 'RETURN_SHIPPING',
          type: 'EXPENSE',
        },
        _sum: { amount: true },
      }),
    ]);
    return {
      data: rows.map(view),
      returnShippingTotal: Number(sum._sum.amount?.toString() ?? 0),
    };
  }

  async create(user: AuthUser, dto: CreateLedgerEntryDto) {
    await this.assertManager(user);
    const category = dto.category ?? 'GENERAL';
    const now = new Date();
    const entryDate = dto.entryDate ?? now;
    const check = checkLedgerLine(
      { type: dto.type, category, amount: dto.amount, entryDate },
      now,
    );
    if (!check.ok)
      throw new BadRequestException({
        code: check.code,
        message: check.message,
      });
    const tenantId = TenantContext.requireTenantId();
    const row = await this.prisma.$transaction(async (tx) => {
      const used = await tx.ledgerEntry.count({ where: { deletedAt: null } });
      if (used >= MAX_ENTRIES)
        throw new BadRequestException({
          code: 'LEDGER_LIMIT',
          message: 'Kayıt sınırına ulaşıldı',
        });
      const created = await tx.ledgerEntry.create({
        data: {
          tenantId,
          entryDate: new Date(day(entryDate)),
          description: dto.description.trim(),
          type: dto.type,
          category,
          orderRef: dto.orderRef?.trim() || null,
          amount: dto.amount.toFixed(2),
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

  /** Soft delete: the line leaves the lists, the row stays. */
  async remove(user: AuthUser, id: string) {
    await this.assertManager(user);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.ledgerEntry.findFirst({
        where: { id, deletedAt: null },
      });
      if (!current) throw notFound();
      await tx.ledgerEntry.update({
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
}
