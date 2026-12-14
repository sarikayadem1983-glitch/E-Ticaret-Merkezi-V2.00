import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { HepsiburadaSync } from './hepsiburada.sync.js';
import { HepsiburadaController } from './hepsiburada.controller.js';
@Module({
  imports: [SyncModule, CatalogModule],
  controllers: [HepsiburadaController],
  providers: [HepsiburadaSync],
})
export class HepsiburadaModule {}
