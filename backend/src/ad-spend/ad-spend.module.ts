import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { AdSpendController } from './ad-spend.controller.js';
import { AdSpendService } from './ad-spend.service.js';

/** Ad spend imported from files (CMP-02). Channel ad APIs are not called. */
@Module({
  imports: [
    AccessModule,
    CampaignsModule,
    CatalogModule,
    CompaniesModule,
    RateLimitModule,
  ],
  controllers: [AdSpendController],
  providers: [AdSpendService],
  exports: [AdSpendService],
})
export class AdSpendModule {}
