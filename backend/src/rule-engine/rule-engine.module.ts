import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { EInvoiceModule } from '../e-invoice/e-invoice.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { RuleEngineController } from './rule-engine.controller.js';
import { RuleEngineService } from './rule-engine.service.js';

/** PH2 rule engine: own tables only; order facts come through OrdersService, sent invoices through EInvoiceService. */
@Module({
  imports: [AccessModule, EInvoiceModule, OrdersModule],
  controllers: [RuleEngineController],
  providers: [RuleEngineService],
})
export class RuleEngineModule {}
