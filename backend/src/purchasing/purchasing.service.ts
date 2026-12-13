import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  CreateOrderDto,
  CreateReceiptDto,
  CreateSupplierDto,
  ListPurchasingQuery,
  UpdateSupplierDto,
} from './purchasing.dto.js';

export const READ = 'inventory:read';
export const WRITE = 'inventory:write';

const MODULE = 'purchasing';
const OPEN = ['ordered', 'partially_received'];
const WITH_LINES = {
  supplier: { select: { name: true } },
  lines: { orderBy: { position: 'asc' } },
} as const;

const notFound = (what: string) =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} bulunamadı` });
const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });

/**
 * CRM-03: suppliers and purchase orders of a company. Stock is written only by
 * InventoryService, in the same transaction as the receipt.
 */
@Injectable()
export class PurchasingService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
  ) {}

  /** AIE-04: units still to be received per variant, from open purchase orders. */
  async openQuantities(companyIds?: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.purchaseOrderLine.groupBy({
      by: ['variantId'],
      where: {
        ...(companyIds ? { companyId: { in: companyIds } } : {}),
        order: { status: { in: ['ordered', 'partially_received'] } },
      },
      _sum: { quantity: true, receivedQuantity: true },
    });
    return new Map(
      rows.map((r) => [
        r.variantId,
        (r._sum.quantity ?? 0) - (r._sum.receivedQuantity ?? 0),
      ]),
    );
  }

  private async assertPermission(
    user: AuthUser,
    companyId: string,
    permission: string,
    what: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound(what);
      throw error;
    }
  }

  /** A tenant role passes the permission check for any id, so the company must exist here. */
  private async assertActiveCompany(companyId: string) {
    if ((await this.companies.activeByIds([companyId])).length > 0) return;
    if ((await this.companies.namesByIds([companyId])).has(companyId)) {
      throw conflict('COMPANY_INACTIVE', 'Firma pasif');
    }
    throw notFound('Firma');
  }

  /** Company filter of the member's readable records. */
  private async readable(user: AuthUser, companyId?: string) {
    const scope = await this.access.companyScope(user, READ);
    if (scope === null) return companyId ? { companyId } : {};
    return {
      companyId: {
        in: companyId ? scope.filter((id) => id === companyId) : scope,
      },
    };
  }

  async listSuppliers(user: AuthUser, q: ListPurchasingQuery) {
    const rows = await this.prisma.supplier.findMany({
      where: await this.readable(user, q.company_id),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return { data: rows };
  }

  async createSupplier(user: AuthUser, dto: CreateSupplierDto) {
    await this.assertPermission(user, dto.companyId, WRITE, 'Firma');
    await this.assertActiveCompany(dto.companyId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: { ...dto, tenantId: TenantContext.requireTenantId() },
      });
      await this.record(user, 'CREATE', 'Supplier', created.id, { name: created.name }, tx);
      return created;
    });
    return { data: row };
  }

  async updateSupplier(user: AuthUser, id: string, dto: UpdateSupplierDto) {
    const found = await this.prisma.supplier.findFirst({
      where: { id },
      select: { companyId: true },
    });
    if (!found) throw notFound('Tedarikçi');
    await this.assertPermission(user, found.companyId, WRITE, 'Tedarikçi');
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({ where: { id }, data: { ...dto } });
      // Contact details stay out of the audit trail: only which fields changed.
      await this.record(user, 'UPDATE', 'Supplier', id, { fields: Object.keys(dto) }, tx);
      return updated;
    });
    return { data: row };
  }

  async listOrders(user: AuthUser, q: ListPurchasingQuery) {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: await this.readable(user, q.company_id),
      include: WITH_LINES,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return { data: await this.present(rows) };
  }

  async getOrder(user: AuthUser, id: string) {
    const row = await this.prisma.purchaseOrder.findFirst({
      where: { id, ...(await this.readable(user)) },
      include: WITH_LINES,
    });
    if (!row) throw notFound('Satın alma siparişi');
    return { data: (await this.present([row]))[0] };
  }

  async createOrder(user: AuthUser, dto: CreateOrderDto) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId },
      select: { companyId: true, isActive: true },
    });
    if (!supplier) throw notFound('Tedarikçi');
    const { companyId } = supplier;
    await this.assertPermission(user, companyId, WRITE, 'Tedarikçi');
    await this.assertActiveCompany(companyId);
    if (!supplier.isActive) {
      throw conflict('SUPPLIER_INACTIVE', 'Tedarikçi pasif');
    }
    const tenantId = TenantContext.requireTenantId();
    const create = () =>
      this.prisma.$transaction(async (tx) => {
        const warehouse = await tx.warehouse.findFirst({
          where: { id: dto.warehouseId, companyId, isActive: true },
          select: { id: true },
        });
        if (!warehouse) throw notFound('Depo');
        const variants = await this.products.variantsForOrder(
          companyId,
          dto.lines.map((l) => l.variantId),
          tx,
        );
        if (variants.length !== dto.lines.length) throw notFound('Varyant');
        const last = await tx.purchaseOrder.findFirst({
          where: { companyId },
          orderBy: { number: 'desc' },
          select: { number: true },
        });
        const order = await tx.purchaseOrder.create({
          data: {
            tenantId,
            companyId,
            supplierId: dto.supplierId,
            warehouseId: warehouse.id,
            number: (last?.number ?? 0) + 1,
            note: dto.note ?? null,
            expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : null,
            createdBy: user.sub,
          },
          select: { id: true, number: true },
        });
        await tx.purchaseOrderLine.createMany({
          data: dto.lines.map((l, position) => ({
            position,
            tenantId,
            companyId,
            orderId: order.id,
            variantId: l.variantId,
            quantity: l.quantity,
            unitCost: l.unitCost ?? null,
          })),
        });
        await this.record(user, 'CREATE', 'PurchaseOrder', order.id, { number: order.number, lines: dto.lines.length }, tx);
        return order.id;
      });
    // Two orders created at once can pick the same number; the unique key forces a retry.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.getOrder(user, await create());
      } catch (error) {
        if (attempt >= 5 || (error as { code?: string }).code !== 'P2002') {
          throw error;
        }
      }
    }
  }

  async cancelOrder(user: AuthUser, id: string) {
    await this.writableOrder(user, id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.purchaseOrder.updateMany({
        where: { id, status: { in: OPEN } },
        data: { status: 'cancelled' },
      });
      if (count === 0) {
        throw conflict('PURCHASE_ORDER_CLOSED', 'Sipariş kapanmış; iptal edilemez');
      }
      await this.record(user, 'UPDATE', 'PurchaseOrder', id, { status: 'cancelled' }, tx);
    });
    return this.getOrder(user, id);
  }

  async receive(user: AuthUser, id: string, dto: CreateReceiptDto) {
    const order = await this.writableOrder(user, id);
    const tenantId = TenantContext.requireTenantId();
    const wanted = dto.lines
      .map((l) => ({ lineId: l.lineId, quantity: l.quantity }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId));
    await this.prisma.$transaction(async (tx) => {
      // Row lock first: receipts of one order run one after the other.
      await tx.purchaseOrder.updateMany({
        where: { id },
        data: { updatedAt: new Date() },
      });
      const repeated = await tx.purchaseReceipt.findFirst({
        where: { orderId: id, receiptKey: dto.receiptKey },
        select: { lines: true },
      });
      if (repeated) {
        const before = repeated.lines as { lineId: string; quantity: number }[];
        const same =
          before.length === wanted.length &&
          wanted.every((l) =>
            before.some((b) => b.lineId === l.lineId && b.quantity === l.quantity),
          );
        if (!same) {
          throw conflict('RECEIPT_KEY_REUSED', 'Bu kabul anahtarı farklı satırlarla kullanılmış');
        }
        return;
      }
      const current = await tx.purchaseOrder.findFirstOrThrow({
        where: { id },
        select: { status: true },
      });
      if (!OPEN.includes(current.status)) {
        throw conflict('PURCHASE_ORDER_CLOSED', 'Sipariş kapanmış; mal kabul yapılamaz');
      }
      const lines = await tx.purchaseOrderLine.findMany({
        where: { orderId: id },
        select: { id: true, variantId: true, quantity: true, receivedQuantity: true },
      });
      const received = wanted.map((w) => {
        const line = lines.find((l) => l.id === w.lineId);
        if (!line) throw notFound('Sipariş satırı');
        if (line.receivedQuantity + w.quantity > line.quantity) {
          throw conflict('OVER_RECEIPT', 'Kabul adedi kalan adedi aşıyor');
        }
        line.receivedQuantity += w.quantity;
        return { line, quantity: w.quantity };
      });
      const receipt = await tx.purchaseReceipt.create({
        data: {
          tenantId,
          orderId: id,
          receiptKey: dto.receiptKey,
          lines: wanted,
          createdBy: user.sub,
        },
        select: { id: true },
      });
      for (const { line } of received) {
        await tx.purchaseOrderLine.updateMany({
          where: { id: line.id },
          data: { receivedQuantity: line.receivedQuantity },
        });
      }
      await this.inventory.receivePurchase(tx, {
        companyId: order.companyId,
        warehouseId: order.warehouseId,
        receiptId: receipt.id,
        actorUserId: user.sub,
        lines: received.map((r) => ({
          variantId: r.line.variantId,
          quantity: r.quantity,
        })),
      });
      const status = lines.every((l) => l.receivedQuantity === l.quantity)
        ? 'received'
        : 'partially_received';
      await tx.purchaseOrder.updateMany({ where: { id }, data: { status } });
      await this.record(user, 'CREATE', 'PurchaseReceipt', receipt.id, { orderId: id, lines: wanted, status }, tx);
    });
    return this.getOrder(user, id);
  }

  private async writableOrder(user: AuthUser, id: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id },
      select: { companyId: true, warehouseId: true },
    });
    if (!order) throw notFound('Satın alma siparişi');
    await this.assertPermission(user, order.companyId, WRITE, 'Satın alma siparişi');
    return order;
  }

  private record(
    user: AuthUser,
    action: 'CREATE' | 'UPDATE',
    entityType: string,
    entityId: string,
    after: Record<string, unknown>,
    tx: PrismaTx,
  ) {
    return this.audit.record(
      { action, module: MODULE, entityType, entityId, actorUserId: user.sub, after },
      tx,
    );
  }

  private async present(
    rows: {
      id: string;
      number: number;
      status: string;
      companyId: string;
      supplierId: string;
      warehouseId: string;
      note: string | null;
      expectedAt: Date | null;
      createdAt: Date;
      supplier: { name: string };
      lines: {
        id: string;
        variantId: string;
        quantity: number;
        receivedQuantity: number;
        unitCost: { toFixed(places: number): string } | null;
      }[];
    }[],
  ) {
    const labels = await this.products.variantLabels([
      ...new Set(rows.flatMap((r) => r.lines.map((l) => l.variantId))),
    ]);
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      companyId: r.companyId,
      supplierId: r.supplierId,
      supplierName: r.supplier.name,
      warehouseId: r.warehouseId,
      note: r.note,
      expectedAt: r.expectedAt?.toISOString().slice(0, 10) ?? null,
      createdAt: r.createdAt.toISOString(),
      lines: r.lines.map((l) => ({
        id: l.id,
        variantId: l.variantId,
        sku: labels.get(l.variantId)?.sku ?? null,
        productName: labels.get(l.variantId)?.name ?? null,
        quantity: l.quantity,
        receivedQuantity: l.receivedQuantity,
        unitCost: l.unitCost?.toFixed(2) ?? null,
      })),
    }));
  }
}
