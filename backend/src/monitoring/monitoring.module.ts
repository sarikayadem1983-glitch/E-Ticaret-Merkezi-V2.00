import { Module } from '@nestjs/common';
import { HealthModule } from '../health/health.module.js';
import { MailModule } from '../mail/mail.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { MonitoringController } from './monitoring.controller.js';
import { MonitoringService } from './monitoring.service.js';

/** OPS-02 metrics and alerts. */
@Module({
  imports: [HealthModule, MailModule, QueueModule, SyncModule],
  controllers: [MonitoringController],
  providers: [MonitoringService],
})
export class MonitoringModule {}
