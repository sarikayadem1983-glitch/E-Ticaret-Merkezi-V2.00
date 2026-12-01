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
import { ReservationsRepository } from '../inventory/inventory.repository.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { canTransition, type OrderStatus } from './order-status.js';
import {
  MANUAL_CHANNEL,
  OrdersService,
  READ,
  WRITE,
} from './orders.service.js';
import type {
  ApproveReturnDto,
  CreateReturnDto,
  ListReturnsQuery,
  RejectReturnDto,
} from './returns.dto.js';

const MODULE = 'orders';
const ENTITY = 'OrderReturn';
/** Restocking writes stock: the approver needs this on top of orders:write. */
const STOCK_WRITE = 'inventory:write';

/** Statuses in which goods have left the warehouse and can come back. */
const RETURNABLE = new Set<OrderStatus>([
  'shipped',
  'at_collection_point',
  'delivered',
  'undelivered',
  'returned',
]);

const orderNotFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Sipariş bulunamadı' });
const returnNotFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'İade bulunamadı' });

const RETURN_FIELDS = {
  id: true,
  companyId: true,
  orderId: true,
  status: true,
  reason: true,
  note: true,
  restock: true,
  decisionNote: true,
  createdBy: true,
  decidedBy: true,
  decidedAt: true,
  createdAt: true,
  updatedAt: true,
  order: { select: { channel: true, externalOrderNo: true } },
  items: {
    select: {
      id: true,
      orderItemId: true,
      quantity: true,
      restockedQuantity: true,
      orderItem: { select: { sku: true, name: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.OrderReturnSelect;

type ReturnRow = Prisma.OrderReturnGetPayload<{
  select: typeof RETURN_FIELDS;
}>;

const view = (r: ReturnRow) => ({
  id: r.id,
  companyId: r.companyId,
  orderId: r.orderId,
  channel: r.order.channel,
  externalOrderNo: r.order.externalOrderNo,
  status: r.status,
  reason: r.reason,
  note: r.note,
  restock: r.restock,
  decisionNote: r.decisionNote,
  createdBy: r.createdBy,
  decidedBy: r.decidedBy,
  decidedAt: r.decidedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  items: r.items.map((i) => ({
    id: i.id,
    orderItemId: i.orderItemId,
    sku: i.orderItem.sku,
    name: i.orderItem.name,
    quantity: i.quantity,
    restockedQuantity: i.restockedQuantity,
  })),
});

/**
 * SHP-01: manual returns of any order whose returns do not come from a synced
 * marketplace account (those are INT-TY-03b claims). Request → approve (with or
 * without restock) or reject. Access follows the order's company like orders do:
 * no role → 404, a role without the permission → 403.
 *
 * Quantities: open (requested) plus approved units of a line never exceed what was
 * ordered; the order row is locked while a request is checked and written, so two
 * concurrent requests cannot both pass. Restocking goes through stock_return, which
 * never puts back more than shipped minus returned (409 STOCK_RETURN_EXCEEDS).
 */
@Injectable()
export class ReturnsService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly reservations: ReservationsRepository,
  ) {}

  private async assertPermission(
    user: AuthUser,
    companyId: string,
    permission: string,
    notFound: () => Error,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound();
      throw error;
    }
  }

  async list(user: AuthUser, q: ListReturnsQuery) {
    const scope = await this.access.companyScope(user, READ);
    let companyIds: string[] | undefined;
    if (scope === null) {
      companyIds = q.company_id ? [q.company_id] : undefined;
    } else {
      companyIds = q.company_id
        ? scope.filter((id) => id === q.company_id)
        : scope;
    }
    const where: Prisma.OrderReturnWhereInput = {
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.orderReturn.findMany({
        where,
        select: RETURN_FIELDS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.per_page,
        take: q.per_page,
      }),
      this.prisma.orderReturn.count({ where }),
    ]);
    return {
      data: rows.map(view),
      meta: { page: q.page, per_page: q.per_page, total },
    };
  }

  /** Returns of one order (order detail screen). */
  async forOrder(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId },
      select: { companyId: true },
    });
    if (!order) throw orderNotFound();
    await this.assertPermission(user, order.companyId, READ, orderNotFound);
    const rows = await this.prisma.orderReturn.findMany({
      where: { orderId },
      select: RETURN_FIELDS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { data: rows.map(view) };
  }

  async get(user: AuthUser, id: string) {
    const row = await this.prisma.orderReturn.findFirst({
      where: { id },
      select: RETURN_FIELDS,
    });
    if (!row) throw returnNotFound();
    await this.assertPermission(user, row.companyId, READ, returnNotFound);
    return { data: view(row) };
  }

  async create(user: AuthUser, orderId: string, dto: CreateReturnDto) {
    const lineIds = dto.items.map((i) => i.orderItemId);
    if (new Set(lineIds).size !== lineIds.length) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Aynı sipariş kalemi iadede bir kez yer alabilir',
      });
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        select: {
          id: true,
          companyId: true,
          status: true,
          channelAccountId: true,
        },
      });
      if (!order) throw orderNotFound();
      await this.assertPermission(user, order.companyId, WRITE, orderNotFound);
      if (order.channelAccountId !== null) {
        throw new ConflictException({
          code: 'CHANNEL_MANAGED',
          message:
            'Bu pazaryeri siparişinin iadeleri pazaryerinden gelir; buradan iade açılamaz',
        });
      }
      if (!RETURNABLE.has(order.status as OrderStatus)) {
        throw new ConflictException({
          code: 'ORDER_NOT_RETURNABLE',
          message: 'Yalnızca kargoya verilmiş siparişler iade edilebilir',
        });
      }
      // Row lock on the order while its quantities are checked and written: two
      // concurrent requests of the same order serialise here. A status changed since
      // the read above → 409 (raw SQL is not allowed in tenant context).
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { updatedAt: new Date() },
      });
      if (count !== 1) {
        throw new ConflictException({
          code: 'CONCURRENT_UPDATE',
          message: 'Sipariş başka bir işlemle değişti; yeniden deneyin',
        });
      }
      const lines = await tx.orderItem.findMany({
        where: { orderId: order.id, id: { in: lineIds } },
        select: { id: true, quantity: true },
      });
      if (lines.length !== lineIds.length) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_ERROR',
          message: 'İade kalemi bu siparişe ait değil',
        });
      }
      const taken = await this.takenQuantities(tx, lineIds);
      const ordered = new Map(lines.map((l) => [l.id, l.quantity]));
      for (const item of dto.items) {
        const left =
          (ordered.get(item.orderItemId) ?? 0) -
          (taken.get(item.orderItemId) ?? 0);
        if (item.quantity > left) {
          throw new ConflictException({
            code: 'RETURN_QUANTITY_EXCEEDS',
            message: `İade adedi kalan adedi aşıyor (kalan ${Math.max(left, 0)})`,
          });
        }
      }
      const tenantId = TenantContext.requireTenantId();
      const created = await tx.orderReturn.create({
        data: {
          tenantId,
          companyId: order.companyId,
          orderId: order.id,
          reason: dto.reason,
          note: dto.note ?? null,
          createdBy: user.sub,
        },
        select: { id: true },
      });
      await tx.orderReturnItem.createMany({
        data: dto.items.map((i) => ({
          tenantId,
          companyId: order.companyId,
          returnId: created.id,
          orderItemId: i.orderItemId,
          quantity: i.quantity,
        })),
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: created.id,
          after: {
            orderId: order.id,
            reason: dto.reason,
            items: dto.items.map((i) => ({
              orderItemId: i.orderItemId,
              quantity: i.quantity,
            })),
          },
        },
        tx,
      );
      return created.id;
    });
    return this.get(user, id);
  }

  /**
   * Approves a requested return. With restock, every line is put back through
   * stock_return in the same transaction (all lines or none). A manual order whose
   * every line is fully returned moves to 'returned'.
   */
  async approve(user: AuthUser, id: string, dto: ApproveReturnDto) {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockRequested(tx, user, id);
      if (dto.restock) {
        await this.assertPermission(
          user,
          row.companyId,
          STOCK_WRITE,
          returnNotFound,
        );
      }
      await this.decide(tx, row.id, user.sub, {
        status: 'approved',
        restock: dto.restock,
        decisionNote: dto.note ?? null,
      });
      for (const item of row.items) {
        if (!dto.restock) continue;
        const n = await this.reservations.restock(
          tx,
          item.orderItemId,
          item.quantity,
          user.sub,
        );
        // The line never consumed stock (no warehouse, unmatched line, order shipped
        // without a reservation): restocking would silently do nothing. Refuse; the
        // user can approve without restock instead.
        if (n === 0) {
          throw new ConflictException({
            code: 'NOTHING_TO_RESTOCK',
            message:
              'Bu kalem stoktan düşülmemiş; stoğa geri alınamaz. Stoğa almadan onaylayın',
          });
        }
        const restocked = item.quantity;
        if (restocked > 0) {
          await tx.orderReturnItem.updateMany({
            where: { id: item.id },
            data: { restockedQuantity: restocked },
          });
        }
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: row.id,
          before: { status: 'requested' },
          after: { status: 'approved', restock: dto.restock },
        },
        tx,
      );
      await this.closeOrderIfFullyReturned(tx, row.orderId, user.sub);
    });
    return this.get(user, id);
  }

  async reject(user: AuthUser, id: string, dto: RejectReturnDto) {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockRequested(tx, user, id);
      await this.decide(tx, row.id, user.sub, {
        status: 'rejected',
        restock: null,
        decisionNote: dto.note ?? null,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: row.id,
          before: { status: 'requested' },
          after: { status: 'rejected' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Reads a return for a decision: must exist, be visible, writable and still requested. */
  private async lockRequested(tx: PrismaTx, user: AuthUser, id: string) {
    const row = await tx.orderReturn.findFirst({
      where: { id },
      select: {
        id: true,
        companyId: true,
        orderId: true,
        status: true,
        items: {
          select: { id: true, orderItemId: true, quantity: true },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) throw returnNotFound();
    await this.assertPermission(user, row.companyId, WRITE, returnNotFound);
    // Serialise every decision of the same order (full-return closure sees all
    // approvals) and re-check that its returns are still managed here.
    const order = await tx.order.findFirst({
      where: { id: row.orderId },
      select: { status: true, channelAccountId: true },
    });
    if (!order) throw returnNotFound();
    if (order.channelAccountId !== null) {
      throw new ConflictException({
        code: 'CHANNEL_MANAGED',
        message:
          'Bu pazaryeri siparişinin iadeleri pazaryerinden gelir; buradan karar verilemez',
      });
    }
    const { count } = await tx.order.updateMany({
      where: { id: row.orderId, status: order.status },
      data: { updatedAt: new Date() },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_UPDATE',
        message: 'Sipariş başka bir işlemle değişti; yeniden deneyin',
      });
    }
    if (row.status !== 'requested') {
      throw new ConflictException({
        code: 'RETURN_ALREADY_DECIDED',
        message: 'Bu iade için karar zaten verilmiş',
      });
    }
    return row;
  }

  /** Conditional update: only one decision wins (concurrent decision → 409). */
  private async decide(
    tx: PrismaTx,
    id: string,
    userId: string,
    data: {
      status: 'approved' | 'rejected';
      restock: boolean | null;
      decisionNote: string | null;
    },
  ) {
    const { count } = await tx.orderReturn.updateMany({
      where: { id, status: 'requested' },
      data: { ...data, decidedBy: userId, decidedAt: new Date() },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'RETURN_ALREADY_DECIDED',
        message: 'Bu iade için karar zaten verilmiş',
      });
    }
  }

  /** Units of each line already in an open or approved return. */
  private async takenQuantities(
    tx: PrismaTx,
    orderItemIds: string[],
  ): Promise<Map<string, number>> {
    const rows = await tx.orderReturnItem.groupBy({
      by: ['orderItemId'],
      where: {
        orderItemId: { in: orderItemIds },
        orderReturn: { status: { in: ['requested', 'approved'] } },
      },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.orderItemId, r._sum.quantity ?? 0]));
  }

  private async closeOrderIfFullyReturned(
    tx: PrismaTx,
    orderId: string,
    userId: string,
  ) {
    const order = await tx.order.findFirst({
      where: { id: orderId },
      select: { id: true, status: true, companyId: true, channel: true },
    });
    if (!order || order.channel !== MANUAL_CHANNEL) return;
    if (!canTransition(order.status as OrderStatus, 'returned')) return;
    const lines = await tx.orderItem.findMany({
      where: { orderId },
      select: { id: true, quantity: true },
    });
    const approved = await tx.orderReturnItem.groupBy({
      by: ['orderItemId'],
      where: {
        orderItemId: { in: lines.map((l) => l.id) },
        orderReturn: { status: 'approved' },
      },
      _sum: { quantity: true },
    });
    const done = new Map(
      approved.map((r) => [r.orderItemId, r._sum.quantity ?? 0]),
    );
    if (lines.every((l) => (done.get(l.id) ?? 0) >= l.quantity)) {
      await this.orders.transition(tx, order, 'returned', {
        source: 'user',
        changedBy: userId,
      });
    }
  }
}
