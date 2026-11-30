import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';

/** CRM-01. Other modules reach customers only through CustomersService. */
@Module({
  imports: [AccessModule, ChannelsModule, RateLimitModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
