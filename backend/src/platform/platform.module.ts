import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { PlatformAdminService } from './platform-admin.service.js';
import {
  PlatformAuthController,
  PlatformStoresController,
} from './platform.controller.js';
import { PlatformStoresService } from './platform-stores.service.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { MailModule } from '../mail/mail.module.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';

@Module({
  imports: [
    RateLimitModule,
    TenantsModule,
    CompaniesModule,
    MembershipsModule,
    PlansModule,
    MailModule,
  ],
  controllers: [PlatformAuthController, PlatformStoresController],
  providers: [PlatformAdminService, PlatformStoresService],
})
export class PlatformModule {}
