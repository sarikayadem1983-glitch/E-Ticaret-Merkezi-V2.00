import {
  Body,
  CanActivate,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Request } from 'express';
import { Public } from '../auth/decorators.js';
import { type ModuleCode, MODULES } from '../plans/modules.catalog.js';
import { PlatformStoresService } from './platform-stores.service.js';
import {
  type PlatformAdminIdentity,
  PlatformAdminService,
} from './platform-admin.service.js';

type PlatformRequest = Request & { platformAdmin?: PlatformAdminIdentity };

export class PlatformLoginDto {
  @IsString()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(6)
  code!: string;
}

/**
 * On every platform route: 404 unless the surface is configured and the caller's
 * address is allowed (PLATFORM_IP_ALLOWLIST, optional).
 */
@Injectable()
export class PlatformEnabledGuard implements CanActivate {
  constructor(
    private readonly admins: PlatformAdminService,
    private readonly config: ConfigService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    this.admins.secret();
    const allowed = (this.config.get<string>('PLATFORM_IP_ALLOWLIST') ?? '')
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (allowed.length === 0) return true;
    const ip = ctx.switchToHttp().getRequest<Request>().ip ?? '';
    if (!allowed.includes(ip.replace(/^::ffff:/i, ''))) {
      throw new NotFoundException();
    }
    return true;
  }
}

/** Requires a platform session. Store access tokens are signed with another secret. */
@Injectable()
export class PlatformSessionGuard implements CanActivate {
  constructor(private readonly admins: PlatformAdminService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PlatformRequest>();
    const [scheme, token] = req.headers.authorization?.split(' ') ?? [];
    req.platformAdmin = await this.admins.session(
      scheme === 'Bearer' && token ? token : '',
    );
    return true;
  }
}

export const CurrentPlatformAdmin = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<PlatformRequest>().platformAdmin,
);

export class StoreStateDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(6)
  code!: string;
}

export class StoreModulesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  tenantIds!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(MODULES, { each: true })
  modules!: ModuleCode[];

  @IsIn(['active', 'disabled'])
  status!: 'active' | 'disabled';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;
}

export class StoreListQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;
}

/** OPS-04: the operator's store list and switches. Platform session only. */
@Public()
@UseGuards(PlatformEnabledGuard, PlatformSessionGuard)
@Controller('platform/stores')
export class PlatformStoresController {
  constructor(private readonly stores: PlatformStoresService) {}

  @Get()
  list(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Query() q: StoreListQuery,
  ) {
    return this.stores.list(admin.id, q.search?.trim() ?? '', q.page ?? 1);
  }

  @Post('portals')
  @HttpCode(HttpStatus.OK)
  async portals(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Body() dto: StoreModulesDto,
  ) {
    return {
      data: await this.stores.setModules(
        admin.id,
        dto.tenantIds,
        dto.modules,
        dto.status,
        dto.reason,
      ),
    };
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StoreStateDto,
  ) {
    await this.stores.setActive(admin.id, id, false, dto.reason, dto.code);
    return { data: { ok: true } };
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  async resume(
    @CurrentPlatformAdmin() admin: PlatformAdminIdentity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StoreStateDto,
  ) {
    await this.stores.setActive(admin.id, id, true, dto.reason, dto.code);
    return { data: { ok: true } };
  }
}

/**
 * OPS-04. @Public() only switches the store guards off; every route here is
 * protected by the platform guards below.
 */
@Public()
@UseGuards(PlatformEnabledGuard)
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(private readonly admins: PlatformAdminService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: PlatformLoginDto) {
    return {
      data: await this.admins.login(dto.email, dto.password, dto.code),
    };
  }

  @Get('me')
  @UseGuards(PlatformSessionGuard)
  me(@CurrentPlatformAdmin() admin: PlatformAdminIdentity) {
    return { data: admin };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(PlatformSessionGuard)
  async logout(@CurrentPlatformAdmin() admin: PlatformAdminIdentity) {
    await this.admins.logout(admin.id);
    return { data: { ok: true } };
  }
}
