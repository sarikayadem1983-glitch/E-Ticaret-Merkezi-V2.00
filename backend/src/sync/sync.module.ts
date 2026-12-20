import { HepsiburadaAdapter } from '../channels/hepsiburada.adapter.js';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { N11Adapter } from '../channels/n11.adapter.js';
import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import {
  CHANNEL_RATE_POLICIES,
  ChannelRateLimiter,
  ratePolicies,
} from './channel-rate-limiter.js';
import { ExternalRefsRepository } from './external-refs.repository.js';
import {
  TrendyolAdapter,
  trendyolBaseUrl,
} from '../channels/trendyol.adapter.js';
import {
  CHANNEL_ADAPTERS,
  ConnectionTestController,
} from './connection-test.controller.js';
import { SyncController } from './sync.controller.js';
import { SyncStatsService } from './sync-stats.service.js';
import { SyncService } from './sync.service.js';

/** INT-02 sync engine. Marketplace modules import it and register their kinds. */
@Module({
  imports: [ChannelsModule, NotificationsModule, RateLimitModule],
  controllers: [SyncController, ConnectionTestController],
  providers: [
    HepsiburadaAdapter,
    N11Adapter,
    AmazonAdapter,
    // Parsed once at startup: an invalid SYNC_RATE_* value stops the app.
    {
      provide: CHANNEL_RATE_POLICIES,
      useFactory: () => ratePolicies(process.env),
    },
    ChannelRateLimiter,
    {
      // One adapter per channel; base URL checked at startup (https only, loopback http for tests).
      provide: CHANNEL_ADAPTERS,
      inject: [HepsiburadaAdapter, N11Adapter, AmazonAdapter],
      useFactory: (
        hepsiburada: HepsiburadaAdapter,
        n11: N11Adapter,
        amazon: AmazonAdapter,
      ) => ({
        hepsiburada,
        n11,
        amazon,
        trendyol: new TrendyolAdapter(
          trendyolBaseUrl(process.env.TRENDYOL_API_BASE),
        ),
      }),
    },
    ExternalRefsRepository,
    SyncService,
    SyncStatsService,
  ],
  exports: [
    HepsiburadaAdapter,
    N11Adapter,
    AmazonAdapter,
    SyncStatsService,
    SyncService,
    ExternalRefsRepository,
    ChannelRateLimiter,
  ],
})
export class SyncModule {}
