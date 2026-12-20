import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { AmazonController } from './amazon.controller.js';
import { AmazonOrdersSync } from './amazon-orders.sync.js';
import { AmazonStockPriceSync } from './amazon-stock-price.sync.js';
import { AmazonSync } from './amazon.sync.js';

@Module({
  imports: [
    SyncModule,
    CatalogModule,
    InventoryModule,
    AccessModule,
    OrdersModule,
  ],
  controllers: [AmazonController],
  providers: [AmazonSync, AmazonStockPriceSync, AmazonOrdersSync],
})
export class AmazonModule {}
