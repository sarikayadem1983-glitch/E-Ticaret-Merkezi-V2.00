import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { N11Controller } from './n11.controller.js';
import { N11Sync } from './n11.sync.js';

@Module({
  imports: [SyncModule, CatalogModule],
  controllers: [N11Controller],
  providers: [N11Sync],
})
export class N11Module {}
