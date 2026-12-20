import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { HepsiburadaSync } from './hepsiburada.sync.js';
import { HepsiburadaOrdersSync } from './hepsiburada-orders.sync.js';
import { HepsiburadaStockPriceSync } from './hepsiburada-stock-price.sync.js';
import { HepsiburadaController } from './hepsiburada.controller.js';
@Module({
  imports: [
    SyncModule,
    CatalogModule,
    InventoryModule,
    AccessModule,
    OrdersModule,
  ],
  controllers: [HepsiburadaController],
  providers: [
    HepsiburadaSync,
    HepsiburadaStockPriceSync,
    HepsiburadaOrdersSync,
  ],
})
export class HepsiburadaModule {}
