import { Module } from '@nestjs/common';
import { IyzicoPaymentProvider } from './iyzico-payment.provider.js';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment-provider.js';
import { loadPaymentsConfig } from './payments.config.js';

/**
 * SUB-02: provides PAYMENT_PROVIDER (`null` when PAYMENT_PROVIDER=none, the default).
 * Supports `mock` (dev/test only) and `iyzico` (Hosted Checkout Form, PCI SAQ-A).
 */
@Module({
  providers: [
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
  exports: [PAYMENT_PROVIDER],
})
export class PaymentsModule {}
