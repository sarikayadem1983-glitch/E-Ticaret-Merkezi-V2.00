import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';
import { ImportJobsController } from './import-jobs.controller.js';
import { ImportJobsService } from './import-jobs.service.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';

/** Product import from CSV (IMP-01, queued: IMP-02) and product/stock export (IMP-04). */
@Module({
  imports: [
    AccessModule,
    CompaniesModule,
    CatalogModule,
    InventoryModule,
    MembershipsModule,
    RateLimitModule,
  ],
  controllers: [ImportsController, ImportJobsController, ExportsController],
  providers: [ImportsService, ImportJobsService, ExportsService],
})
export class ImportsModule {}
