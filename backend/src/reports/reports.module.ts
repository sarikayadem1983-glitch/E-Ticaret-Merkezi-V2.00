import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { MailModule } from '../mail/mail.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { ReportSchedulesService } from './report-schedules.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

import { PurchasingModule } from '../purchasing/purchasing.module.js';

/** Read-only reports (RPT-01/02) + Excel/PDF exports & scheduled email delivery (RPT-03). */
@Module({
  imports: [AccessModule, MailModule, PurchasingModule, RateLimitModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportSchedulesService],
  exports: [ReportsService, ReportSchedulesService],
})
export class ReportsModule {}
