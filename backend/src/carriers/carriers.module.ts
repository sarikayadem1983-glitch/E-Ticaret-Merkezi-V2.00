import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { CarriersController } from './carriers.controller.js';
import { CarriersService } from './carriers.service.js';

/** SHP-03: contracted cargo carriers (Yurtiçi, Aras): credentials via INT-01, read-only tracking. */
@Module({
  imports: [AccessModule, ChannelsModule],
  controllers: [CarriersController],
  providers: [CarriersService],
})
export class CarriersModule {}
