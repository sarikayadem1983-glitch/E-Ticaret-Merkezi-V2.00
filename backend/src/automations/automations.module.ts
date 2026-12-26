import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { AutomationsController } from './automations.controller.js';
import { AutomationsService } from './automations.service.js';

/** AIE-03 rule based price automations: rule → suggestion → approval → apply. */
@Module({
  imports: [AccessModule, CatalogModule, CompaniesModule, InventoryModule],
  controllers: [AutomationsController],
  providers: [AutomationsService],
  exports: [AutomationsService],
})
export class AutomationsModule {}
