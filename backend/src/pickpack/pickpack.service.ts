import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export const READ = 'orders:read';
export const WRITE = 'orders:write';

const MODULE = 'pickpack';
const SESSION = 'PackSession';

export interface Line {
  sku: string;
  barcode: string;
  requiredQty: number;
  scannedQty: number;
}

/** Merges order lines of the same code (two lines of one variant scan as one). Pure. */
export function lineTargets(
  items: { sku: string; quantity: number; variantId: string | null }[],
  barcodes: Map<string, string | null>,
): { sku: string; barcode: string; requiredQty: number }[] {
  const byCode = new Map<
    string,
    { sku: string; barcode: string; requiredQty: number }
  >();
  for (const i of items) {
    const code = ((i.variantId ? barcodes.get(i.variantId) : null) ?? i.sku)
      .trim()
      .slice(0, 50);
    const have = byCode.get(code);
    if (have) have.requiredQty += i.quantity;
    else
      byCode.set(code, { sku: i.sku, barcode: code, requiredQty: i.quantity });
  }
  return [...byCode.values()];
}

const wrongBarcode = () =>
  new BadRequestException({
    code: 'WRONG_BARCODE',
    message: 'Bu barkod siparişte yok',
  });

/**
 * PH2: barcode packing desk. Owns pack_sessions and pack_session_items; orders and variant
 * barcodes come through OrdersService and ProductsService. Scanning never ships the order and
 * never calls a marketplace or the e-invoice provider: finishing only marks the order PACKED.
 */
@Injectable()
export class PickPackService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly orders: OrdersService,
    private readonly products: ProductsService,
    private readonly audit: AuditService,
  ) {}

  async queue(user: AuthUser, q: { company_id?: string; limit: number }) {
    const rows = await this.orders.packingQueue(user, q);
    const sessions = rows.length
      ? await this.prisma.packSession.findMany({
          where: {
            orderId: { in: rows.map((r) => r.id) },
            status: { not: 'COMPLETED' },
          },
          select: {
            orderId: true,
            items: {
              select: { barcode: true, requiredQty: true, scannedQty: true },
            },
          },
        })
      : [];
    const byOrder = new Map(sessions.map((s) => [s.orderId, s.items]));
    const barcodes = await this.products.barcodes([
      ...new Set(
        rows.flatMap((r) =>
          r.items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
        ),
      ),
    ]);
    return {
      data: rows.map((r) => {
        const scanned = new Map(
          (byOrder.get(r.id) ?? []).map((i) => [i.barcode, i.scannedQty]),
        );
        const lines = lineTargets(r.items, barcodes).map((l) => ({
          ...l,
          name: r.items.find((i) => i.sku === l.sku)?.name ?? l.sku,
          scannedQty: scanned.get(l.barcode) ?? 0,
        }));
        return {
          id: r.id,
          companyId: r.companyId,
          channel: r.channel,
          orderNo: r.externalOrderNo,
          packStatus: r.packStatus,
          slaDeadline: r.slaDeadline,
          lines,
        };
      }),
    };
  }

  async scan(user: AuthUser, dto: { orderId: string; barcode: string }) {
    const code = dto.barcode.trim();
    const order = await this.orders.packableOrder(user, dto.orderId);
    const targets = lineTargets(
      order.items,
      await this.products.barcodes(
        order.items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
      ),
    );
    const tenantId = TenantContext.requireTenantId();

    const result = await this.prisma.$transaction(async (tx) => {
      let session = await tx.packSession.findFirst({
        where: { orderId: order.id, status: { not: 'COMPLETED' } },
        select: { id: true, items: true },
      });
      if (!session) {
        // The partial unique index allows one open session per order; a concurrent first scan
        // loses with a unique violation and the caller simply scans again.
        const created = await tx.packSession.create({
          data: {
            tenantId,
            companyId: order.companyId,
            orderId: order.id,
            operatorId: user.sub,
            status: 'SCANNING',
            startedAt: new Date(),
          },
          select: { id: true },
        });
        await tx.packSessionItem.createMany({
          data: targets.map((t) => ({
            tenantId,
            sessionId: created.id,
            sku: t.sku,
            barcode: t.barcode,
            requiredQty: t.requiredQty,
          })),
        });
        session = {
          id: created.id,
          items: await tx.packSessionItem.findMany({
            where: { sessionId: created.id },
          }),
        };
        await this.orders.setPackStatus(order.id, 'PACKING', tx);
      }
      const hit = session.items.find((i) => i.barcode === code);
      if (!hit) throw wrongBarcode();
      const { count } = await tx.packSessionItem.updateMany({
        where: { id: hit.id, scannedQty: { lt: hit.requiredQty } },
        data: { scannedQty: { increment: 1 }, lastScannedAt: new Date() },
      });
      if (count !== 1)
        throw new ConflictException({
          code: 'ALREADY_SCANNED',
          message: 'Bu ürünün tüm adetleri okutuldu',
        });
      const items = await tx.packSessionItem.findMany({
        where: { sessionId: session.id },
        select: {
          sku: true,
          barcode: true,
          requiredQty: true,
          scannedQty: true,
        },
        orderBy: { sku: 'asc' },
      });
      const completed = items.every((i) => i.scannedQty >= i.requiredQty);
      if (completed) {
        await tx.packSession.update({
          where: { id: session.id },
          data: { status: 'COMPLETED', completedAt: new Date() },
        });
        await this.orders.setPackStatus(order.id, 'PACKED', tx);
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: SESSION,
            entityId: session.id,
            after: { orderId: order.id, packed: true },
          },
          tx,
        );
      }
      return { completed, items: items as Line[] };
    });

    return {
      data: {
        status: 'MATCHED' as const,
        completed: result.completed,
        lines: result.items,
        // Label and invoice are not created automatically: both are live, billable actions.
        labelTriggered: false,
        invoiceTriggered: false,
      },
    };
  }
}
