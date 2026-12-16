import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AllowWithoutTwoFactor,
  AnyProduct,
  type AuthUser,
  CurrentUser,
  Public,
} from '../auth/decorators.js';
import type { PlatformAdminIdentity } from './platform-admin.service.js';
import {
  CurrentPlatformAdmin,
  PlatformEnabledGuard,
  PlatformSessionGuard,
} from './platform.controller.js';
import { SupportAccessService } from './support-access.service.js';
import { SUPPORT_VIEWS, type SupportView } from './support-views.repository.js';

export class SupportRequestDto {
  @IsUUID()
  tenantId!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;

  /** Default one hour, at most four. */
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(240)
  minutes?: number;
}

export class SupportReadQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
}

export class SupportApproveDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(20)
  code?: string;
}

/** OPS-04: the operator's side. Platform session only; reads are GET only. */
@Public()
@UseGuards(PlatformEnabledGuard, PlatformSessionGuard)
@Controller('platform/support')
export class PlatformSupportController {
  constructor(private readonly support: SupportAccessService) {}

  @Get()
  async mine(@CurrentPlatformAdmin() admin: PlatformAdminIdentity) {
    return { data: await this.support.mine(admin.id) };
  }

  @Post()
  async request(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Body() dto: SupportRequestDto,
  ) {
    return {
      data: await this.support.request(
        admin.id,
        dto.tenantId,
        dto.reason,
        dto.minutes ?? 60,
      ),
    };
  }

  @Get(':grantId/:view')
  read(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @Param('view', new ParseEnumPipe(SUPPORT_VIEWS)) view: SupportView,
    @Query() q: SupportReadQuery,
  ) {
    return this.support.read(admin.id, grantId, view, q.page ?? 1);
  }
}

/**
 * OPS-04: the store owner's side. @AnyProduct: a store whose portals expired
 * must still be able to answer and to revoke.
 */
@AnyProduct()
@Controller('support-access')
export class SupportAccessController {
  constructor(private readonly support: SupportAccessService) {}

  @AllowWithoutTwoFactor()
  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { data: await this.support.list(user) };
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportApproveDto,
  ) {
    return {
      data: await this.support.approve(user, id, dto.password, dto.code),
    };
  }

  @AllowWithoutTwoFactor()
  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.support.reject(user, id);
    return { data: { ok: true } };
  }

  @AllowWithoutTwoFactor()
  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.support.revoke(user, id);
    return { data: { ok: true } };
  }
}
