import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { EInvoiceAccountsController, EInvoicesController } from './e-invoice.controller.js';
import {
  HepsiburadaInvoiceLinkSender,
  type InvoiceLinkSender,
  TrendyolInvoiceLinkSender,
} from './channels/invoice-link-sender.js';
import { DesktopMigrationService } from './desktop-migration.service.js';
import { E_INVOICE_PROVIDERS, EInvoiceService, type ProviderRegistry } from './e-invoice.service.js';
import {
  INVOICE_LINK_SENDERS,
  InvoiceLinkService,
  type InvoiceLinkSenderRegistry,
} from './invoice-link.service.js';
import { TrendyolEfaturamProvider } from './providers/trendyol-efaturam.provider.js';

/**
 * EFT-01/02. Credentials use the channel KEKs (CREDENTIAL_CIPHER from ChannelsModule).
 * Live integrator calls need EINVOICE_LIVE_CALLS=true (default false; user approval).
 */
@Module({
  imports: [AccessModule, ChannelsModule, CompaniesModule, CustomersModule, OrdersModule, PlanLimitsModule, RateLimitModule],
  controllers: [EInvoiceAccountsController, EInvoicesController],
  providers: [
    EInvoiceService,
    DesktopMigrationService,
    InvoiceLinkService,
    {
      provide: INVOICE_LINK_SENDERS,
      useFactory: (): InvoiceLinkSenderRegistry => {
        const allowLive = process.env.EINVOICE_LIVE_SEND_LINK === 'true';
        return new Map<string, InvoiceLinkSender>([
          ['trendyol', new TrendyolInvoiceLinkSender({ allowLive })],
          ['hepsiburada', new HepsiburadaInvoiceLinkSender({ allowLive })],
        ]);
      },
    },
    {
      provide: E_INVOICE_PROVIDERS,
      useFactory: (): ProviderRegistry =>
        new Map([
          [
            'trendyol-efaturam',
            new TrendyolEfaturamProvider({ allowLive: process.env.EINVOICE_LIVE_CALLS === 'true' }),
          ],
        ]),
    },
  ],
  exports: [EInvoiceService],
})
export class EInvoiceModule {}
