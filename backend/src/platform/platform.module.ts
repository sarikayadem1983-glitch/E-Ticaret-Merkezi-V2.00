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
import { AuthModule } from '../auth/auth.module.js';
import { PlansModule } from '../plans/plans.module.js';
import { SupportAccessService } from './support-access.service.js';
import { SupportViewsRepository } from './support-views.repository.js';
import {
  PlatformSupportController,
  SupportAccessController,
} from './support.controller.js';
import { TenantsModule } from '../tenants/tenants.module.js';

@Module({
  imports: [
    RateLimitModule,
    AuthModule,
    TenantsModule,
    CompaniesModule,
    MembershipsModule,
    PlansModule,
    MailModule,
  ],
  controllers: [
    PlatformAuthController,
    PlatformStoresController,
    PlatformSupportController,
    SupportAccessController,
  ],
  providers: [
    PlatformAdminService,
    PlatformStoresService,
    SupportAccessService,
    SupportViewsRepository,
  ],
})
export class PlatformModule {}
