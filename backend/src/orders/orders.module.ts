import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module.js';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { ReturnsController } from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

/** Orders (ORD-02). Variants are read through ProductsService, companies through CompaniesService. */
@Module({
  imports: [
    AccessModule,
    CompaniesModule,
    CatalogModule,
    InventoryModule,
    CustomersModule,
    RateLimitModule,
  ],
  controllers: [OrdersController, ReturnsController],
  providers: [OrdersService, ReturnsService],
  exports: [OrdersService],
})
export class OrdersModule {}
