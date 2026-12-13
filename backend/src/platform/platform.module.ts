import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { PlatformAuthController } from './platform.controller.js';

@Module({
  imports: [RateLimitModule],
  controllers: [PlatformAuthController],
  providers: [PlatformAdminService],
})
export class PlatformModule {}
