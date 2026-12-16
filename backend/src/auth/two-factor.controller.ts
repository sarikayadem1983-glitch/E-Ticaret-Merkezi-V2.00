import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Patch,
  Post,
} from '@nestjs/common';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import { AuthService } from './auth.service.js';
import {
  AllowWithoutTwoFactor,
  type AuthUser,
  CurrentUser,
  Products,
  Public,
  RequirePermissions,
} from './decorators.js';
import {
  ConfirmTwoFactorDto,
  SetupTwoFactorDto,
  DisableTwoFactorDto,
  RegenerateRecoveryCodesDto,
  UpdateTwoFactorPolicyDto,
  VerifyTwoFactorLoginDto,
} from './two-factor.dto.js';
import { TwoFactorService } from './two-factor.service.js';

@Products('pazarvision', 'faturakes')
@Controller('auth')
export class TwoFactorController {
  constructor(
    private readonly twoFactor: TwoFactorService,
    private readonly auth: AuthService,
    private readonly limits: AuthRateLimitService,
  ) {}

  @AllowWithoutTwoFactor()
  @Get('2fa/status')
  async status(@CurrentUser() user: AuthUser) {
    return { data: await this.twoFactor.getStatus(user) };
  }

  @AllowWithoutTwoFactor()
  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  async setup(@CurrentUser() user: AuthUser, @Body() dto: SetupTwoFactorDto) {
    await this.limits.beforeTwoFactorAction(user.sub);
    return { data: await this.twoFactor.setup(user, dto.password) };
  }

  @AllowWithoutTwoFactor()
  @Post('2fa/confirm')
  @HttpCode(HttpStatus.OK)
  async confirm(
    @CurrentUser() user: AuthUser,
    @Body() dto: ConfirmTwoFactorDto,
  ) {
    await this.limits.beforeTwoFactorAction(user.sub);
    return { data: await this.twoFactor.confirm(user, dto.code) };
  }

  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  async disable(
    @CurrentUser() user: AuthUser,
    @Body() dto: DisableTwoFactorDto,
  ) {
    await this.limits.beforeTwoFactorAction(user.sub);
    return {
      data: await this.twoFactor.disable(user, dto.password, dto.code),
    };
  }

  @Post('2fa/recovery-codes/regenerate')
  @HttpCode(HttpStatus.OK)
  async regenerate(
    @CurrentUser() user: AuthUser,
    @Body() dto: RegenerateRecoveryCodesDto,
  ) {
    await this.limits.beforeTwoFactorAction(user.sub);
    return {
      data: await this.twoFactor.regenerateRecoveryCodes(
        user,
        dto.password,
        dto.code,
      ),
    };
  }

  @Patch('2fa/policy')
  @RequirePermissions('users:manage')
  async updatePolicy(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateTwoFactorPolicyDto,
  ) {
    return {
      data: await this.twoFactor.updatePolicy(user, dto.require2faForAdmins),
    };
  }

  /** Second step of 2FA login: verifies challenge token + TOTP or single-use recovery code. */
  @Public()
  @Post('login/2fa')
  @HttpCode(HttpStatus.OK)
  async verifyLogin(
    @Body() dto: VerifyTwoFactorLoginDto,
    @Ip() ip: string,
  ) {
    return {
      data: await this.auth.completeTwoFactorLogin(
        dto.challengeToken,
        dto.code,
        ip,
      ),
    };
  }
}
