import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/decorators.js';
import { ProductsService } from '../catalog/products.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  atp,
  daysUntilStockout,
  salesVelocity,
  stockoutSeverity,
} from '../ops-engines/stock-atp.js';
import { OrdersService } from '../orders/orders.service.js';

/** Window of the sales-velocity average. */
export const VELOCITY_DAYS = 14;

/**
 * PH2: available-to-promise report. It only composes read methods of the modules that own the
 * data (stock, variants, orders); it owns no table and writes nothing.
 */
@Injectable()
export class WarehouseService {
  constructor(
    private readonly inventory: InventoryService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
  ) {}

  async atpReport(
    user: AuthUser,
    q: { company_id?: string; page: number; per_page: number },
  ) {
    const totals = await this.inventory.totalsByVariant(user, q.company_id);
    const start = (q.page - 1) * q.per_page;
    const page = totals.slice(start, start + q.per_page);
    const ids = page.map((t) => t.variantId);
    const [labels, safety, sold] = await Promise.all([
      this.products.variantLabels(ids),
      this.products.safetyStocks(ids),
      this.orders.soldUnitsByVariant(ids, VELOCITY_DAYS),
    ]);
    const data = page.map((t) => {
      const safetyStock = safety.get(t.variantId) ?? 0;
      const available = atp(t.onHand, t.reserved, safetyStock);
      const velocity = salesVelocity(sold.get(t.variantId) ?? 0, VELOCITY_DAYS);
      const days = daysUntilStockout(available, velocity);
      return {
        variantId: t.variantId,
        companyId: t.companyId,
        sku: labels.get(t.variantId)?.sku ?? null,
        productName: labels.get(t.variantId)?.name ?? null,
        physical: t.onHand,
        reserved: t.reserved,
        safety: safetyStock,
        atp: available,
        dailySalesVelocity: velocity,
        daysUntilStockout: days,
        severity: stockoutSeverity(days),
      };
    });
    return {
      data,
      meta: { page: q.page, per_page: q.per_page, total: totals.length },
    };
  }
}
