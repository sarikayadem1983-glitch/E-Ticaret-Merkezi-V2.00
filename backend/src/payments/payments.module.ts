import { Module } from '@nestjs/common';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment-provider.js';
import { loadPaymentsConfig } from './payments.config.js';

/**
 * SUB-02: provides PAYMENT_PROVIDER (null when PAYMENT_PROVIDER=none, the
 * default). No endpoints yet: checkout, webhook route and subscription
 * records come with the real provider.
 */
@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      // process.env already holds .env (ConfigModule loads it first).
      useFactory: () => {
        const config = loadPaymentsConfig(process.env);
        return config.provider === 'mock'
          ? new MockPaymentProvider(config.webhookSecret!)
          : null;
      },
    },
  ],
  exports: [PAYMENT_PROVIDER],
})
export class PaymentsModule {}
