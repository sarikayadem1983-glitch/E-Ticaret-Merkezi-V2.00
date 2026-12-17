import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { AdSpendModule } from '../ad-spend/ad-spend.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { ProfitModule } from '../profit/profit.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { CampaignAdviceController } from './campaign-advice.controller.js';
import { CampaignAdviceService } from './campaign-advice.service.js';

/**
 * CMP-03: campaign budget and discount advice. Reads other modules only through their
 * public services and writes nothing.
 */
@Module({
  imports: [
    AccessModule,
    AdSpendModule,
    CampaignsModule,
    CatalogModule,
    CompaniesModule,
    ProfitModule,
    RateLimitModule,
  ],
  controllers: [CampaignAdviceController],
  providers: [CampaignAdviceService],
})
export class CampaignAdviceModule {}
