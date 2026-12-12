import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { AiEngineModule } from '../ai-engine/ai-engine.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AiUploadController } from './ai-upload.controller.js';
import { AiUploadService } from './ai-upload.service.js';

@Module({
  imports: [AccessModule, AiEngineModule, CatalogModule],
  controllers: [AiUploadController],
  providers: [AiUploadService],
  exports: [AiUploadService],
})
export class AiUploadModule {}
