import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { IyzicoPaymentProvider } from './iyzico-payment.provider.js';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment-provider.js';
import { PortalBillingService } from './portal-billing.service.js';
import { loadPaymentsConfig } from './payments.config.js';

/**
 * SUB-02/03: provides PAYMENT_PROVIDER (`null` when PAYMENT_PROVIDER=none, the default)
 * along with subscription checkout, dunning lifecycle, and signed webhook endpoints.
 */
@Module({
  imports: [PlansModule],
  controllers: [BillingController],
  providers: [
    BillingService,
    PortalBillingService,
    {
      provide: PAYMENT_PROVIDER,
      // process.env already holds .env (ConfigModule loads it first).
      useFactory: () => {
        const config = loadPaymentsConfig(process.env);
        if (config.provider === 'mock') {
          return new MockPaymentProvider(config.webhookSecret);
        }
        if (config.provider === 'iyzico') {
          return new IyzicoPaymentProvider({
            apiKey: config.apiKey,
            secretKey: config.secretKey,
            baseUrl: config.baseUrl,
            webhookSecret: config.webhookSecret,
          });
        }
        return null;
      },
    },
  ],
  exports: [PAYMENT_PROVIDER, BillingService],
})
export class PaymentsModule {}
