import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

@Module({
  exports: [HealthService],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
