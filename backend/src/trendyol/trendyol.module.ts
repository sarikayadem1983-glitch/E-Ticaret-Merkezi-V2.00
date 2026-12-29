import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import {
  TrendyolAdapter,
  trendyolBaseUrl,
} from '../channels/trendyol.adapter.js';
import { SyncModule } from '../sync/sync.module.js';
import {
  TRENDYOL_ADAPTER,
  TrendyolProductsSync,
} from './trendyol-products.sync.js';
import { TrendyolImageDownloader } from './trendyol-image-downloader.js';
import { TrendyolController } from './trendyol.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { TrendyolStockPriceSync } from './trendyol-stock-price.sync.js';
import { TrendyolStockPricePush } from './trendyol-stock-price-push.sync.js';
import { OrdersModule } from '../orders/orders.module.js';
import { TrendyolOrdersSync } from './trendyol-orders.sync.js';
import { TrendyolClaimsSync } from './trendyol-claims.sync.js';
import { TrendyolQuestionsSync } from './trendyol-questions.sync.js';
import { TrendyolBuyboxSync } from './trendyol-buybox.sync.js';
import { ChannelQuestionsModule } from '../channel-questions/channel-questions.module.js';
import { ChannelBuyboxModule } from '../channel-buybox/channel-buybox.module.js';
import { TrendyolContentPush } from './trendyol-content-push.sync.js';
import { TrendyolLabelController } from './trendyol-label.controller.js';
import { TrendyolCarrierController } from './trendyol-carrier.controller.js';
import { TrendyolPackageStatusController } from './trendyol-package-status.controller.js';
import { TrendyolClaimsController } from './trendyol-claims.controller.js';
import { TrendyolQuestionsController } from './trendyol-questions.controller.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';

import { TrendyolCategoriesSync } from './trendyol-categories.sync.js';

import { ListingImageController } from './listing-image.controller.js';
import { TrendyolProductCreate } from './trendyol-product-create.sync.js';
import { TrendyolSendLock } from './trendyol-send-lock.js';
import {
  TrendyolWebhookController,
  TrendyolWebhookSettingsController,
} from './trendyol-webhook.controller.js';
import { TrendyolWebhookService } from './trendyol-webhook.service.js';

/** Trendyol sync kinds (INT-TY-*). Registers them with the INT-02 engine. */
@Module({
  imports: [
    SyncModule,
    CatalogModule,
    AccessModule,
    InventoryModule,
    OrdersModule,
    ChannelQuestionsModule,
    ChannelBuyboxModule,
    ChannelsModule,
    CompaniesModule,
    RateLimitModule,
    TenantsModule,
  ],
  controllers: [
    TrendyolController,
    TrendyolLabelController,
    TrendyolCarrierController,
    TrendyolPackageStatusController,
    TrendyolClaimsController,
    TrendyolQuestionsController,
    ListingImageController,
    TrendyolWebhookController,
    TrendyolWebhookSettingsController,
  ],
  providers: [
    {
      provide: TRENDYOL_ADAPTER,
      useFactory: () =>
        new TrendyolAdapter(trendyolBaseUrl(process.env.TRENDYOL_API_BASE)),
    },
    {
      provide: TrendyolImageDownloader,
      useFactory: () => new TrendyolImageDownloader(),
    },
    TrendyolProductsSync,
    TrendyolStockPriceSync,
    TrendyolStockPricePush,
    TrendyolOrdersSync,
    TrendyolClaimsSync,
    TrendyolQuestionsSync,
    TrendyolBuyboxSync,
    TrendyolContentPush,
    TrendyolCategoriesSync,
    TrendyolProductCreate,
    TrendyolSendLock,
    TrendyolWebhookService,
  ],
})
export class TrendyolModule {}
