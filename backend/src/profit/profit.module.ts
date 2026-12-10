import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { ProfitController } from './profit.controller.js';
import { ProfitRepository } from './profit.repository.js';
import { ProfitService } from './profit.service.js';

@Module({
  imports: [AccessModule, CompaniesModule, CatalogModule, OrdersModule],
  controllers: [ProfitController],
  providers: [ProfitRepository, ProfitService],
  exports: [ProfitService],
})
export class ProfitModule {}
