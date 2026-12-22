import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ChannelBuyboxController } from './channel-buybox.controller.js';
import { ChannelBuyboxService } from './channel-buybox.service.js';

/** Sole owner of `channel_buybox`; exported for marketplace sync handlers. */
@Module({
  imports: [AccessModule, CatalogModule],
  controllers: [ChannelBuyboxController],
  providers: [ChannelBuyboxService],
  exports: [ChannelBuyboxService],
})
export class ChannelBuyboxModule {}
