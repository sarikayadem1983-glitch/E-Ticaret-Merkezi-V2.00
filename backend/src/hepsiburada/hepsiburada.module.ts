import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { HepsiburadaClaimsController } from './hepsiburada-claims.controller.js';
import { HepsiburadaController } from './hepsiburada.controller.js';
import { HepsiburadaOrderActionsController } from './hepsiburada-order-actions.controller.js';
import { HepsiburadaOrdersSync } from './hepsiburada-orders.sync.js';
import { HepsiburadaStockPriceSync } from './hepsiburada-stock-price.sync.js';
import { HepsiburadaSync } from './hepsiburada.sync.js';

@Module({
  imports: [
    SyncModule,
    CatalogModule,
    InventoryModule,
    AccessModule,
    OrdersModule,
    ChannelsModule,
    RateLimitModule,
  ],
  controllers: [
    HepsiburadaController,
    HepsiburadaOrderActionsController,
    HepsiburadaClaimsController,
  ],
  providers: [
    HepsiburadaSync,
    HepsiburadaStockPriceSync,
    HepsiburadaOrdersSync,
  ],
})
export class HepsiburadaModule {}
