import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { StringValue } from 'ms';
import { AccessModule } from '../access/access.module.js';
import { AccountPrivacyService } from './account-privacy.service.js';
import { AccountsService } from './accounts.service.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { RecoveryModule } from '../recovery/recovery.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { CaptchaService } from './captcha.service.js';
import { JwtAuthGuard, PermissionsGuard, ProductGuard } from './guards.js';
import { PasswordBreachService } from './password-breach.service.js';
import { TokenService } from './token.service.js';
import { TwoFactorController } from './two-factor.controller.js';
import { TwoFactorService } from './two-factor.service.js';

@Module({
  imports: [
    MailModule,
    AccessModule,
    TenantsModule,
    MembershipsModule,
    RateLimitModule,
    RecoveryModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_ACCESS_SECRET') ?? '';
        if (secret.length < 32) {
          throw new Error('JWT_ACCESS_SECRET en az 32 karakter olmalı');
        }
        return {
          secret,
          signOptions: {
            expiresIn: (config.get<string>('JWT_ACCESS_EXPIRES_IN') ??
              '15m') as StringValue,
            algorithm: 'HS256',
          },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController, TwoFactorController],
  providers: [
    AccountPrivacyService,
    AccountsService,
    AuthRateLimitService,
    AuthRepository,
    AuthService,
    CaptchaService,
    PasswordBreachService,
    TokenService,
    TwoFactorService,
    // Order matters: authenticate (and bind tenant) before checking permissions.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: ProductGuard },
  ],
  exports: [
    AccountsService,
    AuthRateLimitService,
    CaptchaService,
    PasswordBreachService,
    TwoFactorService,
  ],
})
export class AuthModule {}
