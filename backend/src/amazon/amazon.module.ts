import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { AmazonController } from './amazon.controller.js';
import { AmazonSync } from './amazon.sync.js';

@Module({
  imports: [SyncModule, CatalogModule],
  controllers: [AmazonController],
  providers: [AmazonSync],
})
export class AmazonModule {}
