import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { LedgerController } from './ledger.controller.js';
import { LedgerService } from './ledger.service.js';

/** Manual income/expense lines: owns its table, reads no other module's tables. */
@Module({
  imports: [AccessModule],
  controllers: [LedgerController],
  providers: [LedgerService],
})
export class LedgerModule {}
