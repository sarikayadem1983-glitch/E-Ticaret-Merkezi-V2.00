import { HepsiburadaModule } from './hepsiburada/hepsiburada.module.js';
import { N11Module } from './n11/n11.module.js';
import { AmazonModule } from './amazon/amazon.module.js';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EnvValidationCheck } from './config/env.validation.js';
import { AdSpendModule } from './ad-spend/ad-spend.module.js';
import { CampaignAdviceModule } from './campaign-advice/campaign-advice.module.js';
import { AiAssistantModule } from './ai-assistant/ai-assistant.module.js';
import { AiEngineModule } from './ai-engine/ai-engine.module.js';
import { AiUploadModule } from './ai-upload/ai-upload.module.js';
import { AutomationsModule } from './automations/automations.module.js';
import { CompetitorsModule } from './competitors/competitors.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { PickPackModule } from './pickpack/pickpack.module.js';
import { RuleEngineModule } from './rule-engine/rule-engine.module.js';
import { WarehouseModule } from './warehouse/warehouse.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CampaignsModule } from './campaigns/campaigns.module.js';
import { CarriersModule } from './carriers/carriers.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { ImportsModule } from './imports/imports.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { EInvoiceModule } from './e-invoice/e-invoice.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PlansModule } from './plans/plans.module.js';
import { PurchasingModule } from './purchasing/purchasing.module.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import { ProfitModule } from './profit/profit.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SettlementsModule } from './settlements/settlements.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { ChannelQuestionsModule } from './channel-questions/channel-questions.module.js';
import { ChannelBuyboxModule } from './channel-buybox/channel-buybox.module.js';
import { RecoveryModule } from './recovery/recovery.module.js';
import { CompaniesModule } from './companies/companies.module.js';
import { RequestContextMiddleware } from './common/request-context.middleware.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { MailModule } from './mail/mail.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { QueueModule } from './queue/queue.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SyncModule } from './sync/sync.module.js';
import { TrendyolModule } from './trendyol/trendyol.module.js';
import { UsersModule } from './users/users.module.js';
import { TenantContextMiddleware } from './tenancy/tenant-context.middleware.js';
import { PlatformModule } from './platform/platform.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../.env', '.env'] }),
    DatabaseModule,
    AuditModule,
    AuthModule,
    AutomationsModule,
    PickPackModule,
    RuleEngineModule,
    CompetitorsModule,
    LedgerModule,
    WarehouseModule,
    PlatformModule,
    CompaniesModule,
    CatalogModule,
    CampaignsModule,
    AdSpendModule,
    CampaignAdviceModule,
    CarriersModule,
    AiEngineModule,
    AiAssistantModule,
    AiUploadModule,
    OrdersModule,
    CustomersModule,
    EInvoiceModule,
    PaymentsModule,
    PlansModule,
    ProfitModule,
    PurchasingModule,
    MonitoringModule,
    InventoryModule,
    ReportsModule,
    SettlementsModule,
    ImportsModule,
    DashboardModule,
    ChannelsModule,
    ChannelQuestionsModule,
    ChannelBuyboxModule,
    RecoveryModule,
    HealthModule,
    InvitationsModule,
    // Validates mail settings at startup; production refuses log/plain SMTP.
    MailModule,
    NotificationsModule,
    QueueModule,
    // INF-12: validates storage settings at startup; production requires a bucket.
    StorageModule,
    SyncModule,
    TrendyolModule,
    HepsiburadaModule,
    N11Module,
    AmazonModule,
    UsersModule,
  ],
  // INF-13: invalid or (in production) weak configuration stops the app at startup.
  providers: [EnvValidationCheck],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(RequestContextMiddleware, TenantContextMiddleware)
      .forRoutes('*path');
  }
}
