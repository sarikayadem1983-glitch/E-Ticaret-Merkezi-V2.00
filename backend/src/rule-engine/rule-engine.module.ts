import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { AutomationsModule } from '../automations/automations.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { EInvoiceModule } from '../e-invoice/e-invoice.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { RuleEngineController } from './rule-engine.controller.js';
import { RuleEngineService } from './rule-engine.service.js';

/** PH2 rule engine: own tables only; every other module is reached through its service. */
@Module({
  imports: [
    AccessModule,
    AutomationsModule,
    CatalogModule,
    CompaniesModule,
    EInvoiceModule,
    InventoryModule,
    OrdersModule,
  ],
  controllers: [RuleEngineController],
  providers: [RuleEngineService],
})
export class RuleEngineModule {}
