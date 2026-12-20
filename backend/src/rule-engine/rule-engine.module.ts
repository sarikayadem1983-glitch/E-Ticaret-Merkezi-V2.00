import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { RuleEngineController } from './rule-engine.controller.js';
import { RuleEngineService } from './rule-engine.service.js';

/** PH2 rule engine: own tables only; order facts come through OrdersService. */
@Module({
  imports: [AccessModule, OrdersModule],
  controllers: [RuleEngineController],
  providers: [RuleEngineService],
})
export class RuleEngineModule {}
