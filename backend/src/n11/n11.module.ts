import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { N11Controller } from './n11.controller.js';
import { N11StockPriceSync } from './n11-stock-price.sync.js';
import { N11Sync } from './n11.sync.js';

@Module({
  imports: [SyncModule, CatalogModule, InventoryModule, AccessModule],
  controllers: [N11Controller],
  providers: [N11Sync, N11StockPriceSync],
})
export class N11Module {}
