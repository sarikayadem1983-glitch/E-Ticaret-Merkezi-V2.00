import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
} from '@nestjs/common';
import { AccountPrivacyService } from './account-privacy.service.js';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import {
  AbortSwitchTenantDto,
  EraseAccountDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  SwitchTenantDto,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { BulkLimit } from '../rate-limit/bulk-limit.guard.js';
import { CaptchaService } from './captcha.service.js';
import { AllowWithoutTwoFactor, type AuthUser, CurrentUser, Public, Products } from './decorators.js';
import { PasswordBreachService } from './password-breach.service.js';

/** FKC-01: shared by PazarVision and FaturaKes Cloud. */
@Products('pazarvision', 'faturakes')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limits: AuthRateLimitService,
    private readonly privacy: AccountPrivacyService,
    private readonly captcha: CaptchaService,
    private readonly passwordBreach: PasswordBreachService,
  ) {}

  /**
   * INF-20: the same 202 answer for every address, new or taken, and no
   * session: the account is created (or its owner notified) after the
   * response, and the user signs in after reading the e-mail.
   */
  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(@Body() dto: RegisterDto, @Ip() ip: string) {
    await this.limits.beforeRegister(ip);
    await this.captcha.verify(dto.captchaToken, ip);
    await this.passwordBreach.assertNotCompromised(dto.password);
    if (await this.limits.registerAccountAllowed(dto.email)) {
      await this.auth.register(dto);
    }
    return { data: { status: 'check-email' } };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Ip() ip: string) {
    if (this.captcha.isEnabled()) {
      const fails = await this.limits.loginFailureCount(ip, dto.email);
      if (fails >= this.captcha.getLoginThreshold()) {
        await this.captcha.verify(dto.captchaToken, ip);
      }
    }
    await this.limits.beforeLogin(ip, dto.email);
    const data = await this.auth.login(dto);
    // USR-20: do not mark IP as trusted until 2FA is actually completed.
    if (!('mfaRequired' in data)) {
      await this.limits.loginSucceeded(ip, dto.email);
    }
    return { data };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshTokenDto, @Ip() ip: string) {
    await this.limits.beforeRefresh(ip);
    return { data: await this.auth.refresh(dto.refreshToken) };
  }

  @AllowWithoutTwoFactor()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentUser() user: AuthUser, @Body() dto: RefreshTokenDto) {
    await this.auth.logout(user.sub, dto.refreshToken);
  }

  @AllowWithoutTwoFactor()
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return { data: await this.auth.me(user.tid, user.sub, user.perms) };
  }

  /**
   * OPS-05: the caller's own personal data (KVKK m.11), as a JSON download.
   */
  @Get('me/export')
  @BulkLimit('export')
  async exportMe(@CurrentUser() user: AuthUser) {
    return { data: await this.privacy.exportOwnData(user.sub) };
  }

  /**
   * OPS-05: erases the caller's own account after re-checking the password.
   * 409 OWNER_CANNOT_ERASE while the caller owns a live store.
   */
  @Post('me/erase')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eraseMe(@CurrentUser() user: AuthUser, @Body() dto: EraseAccountDto) {
    await this.privacy.eraseOwnAccount(user.sub, dto.password);
  }

  /** The caller's active stores; `current` marks the one this token is for. */
  @AllowWithoutTwoFactor()
  @Get('memberships')
  async memberships(@CurrentUser() user: AuthUser) {
    return { data: await this.auth.listMemberships(user.sub, user.tid) };
  }

  /**
   * Swaps the session's refresh token for a token pair of another store the
   * user is an active member of. 404 when there is no such membership.
   */
  @AllowWithoutTwoFactor()
  @Post('switch-tenant')
  @HttpCode(HttpStatus.OK)
  async switchTenant(
    @CurrentUser() user: AuthUser,
    @Body() dto: SwitchTenantDto,
  ) {
    return {
      data: await this.auth.switchTenant(user, dto.tenantId, dto.refreshToken),
    };
  }

  /**
   * BFF only: undoes a switch whose new session could not be stored (INF-18).
   * Not rate limited on purpose: the limiter needs Redis, and this runs when
   * Redis is down. Possession of both refresh tokens is required.
   */
  @Public()
  @AllowWithoutTwoFactor()
  @Post('switch-tenant/abort')
  @HttpCode(HttpStatus.NO_CONTENT)
  async abortSwitchTenant(@Body() dto: AbortSwitchTenantDto) {
    await this.auth.abortSwitchTenant(
      dto.refreshToken,
      dto.previousRefreshToken,
    );
  }
}
