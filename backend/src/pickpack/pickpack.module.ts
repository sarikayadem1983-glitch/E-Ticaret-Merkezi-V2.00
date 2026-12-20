import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PickPackController } from './pickpack.controller.js';
import { PickPackService } from './pickpack.service.js';

@Module({
  imports: [AccessModule, CatalogModule, OrdersModule],
  controllers: [PickPackController],
  providers: [PickPackService],
})
export class PickPackModule {}
