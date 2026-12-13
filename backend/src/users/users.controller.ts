import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
  Products,
} from '../auth/decorators.js';
import { TransferOwnershipDto, UpdateAccessDto } from './users.dto.js';
import { UsersService } from './users.service.js';

/** FKC-01: shared by PazarVision and FaturaKes Cloud. */
@Products('pazarvision', 'faturakes')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users:read')
  async list() {
    return { data: await this.users.list() };
  }

  @Get(':userId')
  @RequirePermissions('users:read')
  async detail(
    @Param(
      'userId',
      new ParseUUIDPipe({
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      }),
    )
    userId: string,
  ) {
    return { data: await this.users.detail(userId) };
  }

  @Put(':userId/access')
  @RequirePermissions('users:manage')
  async updateAccess(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateAccessDto,
  ) {
    return { data: await this.users.updateAccess(user, userId, dto) };
  }

  /** USR-21: owner only, with password (and 2FA code) again. */
  @Post(':userId/transfer-ownership')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:manage')
  async transferOwnership(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    return { data: await this.users.transferOwnership(user, userId, dto) };
  }

  @Post(':userId/deactivate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:manage')
  async deactivate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return { data: await this.users.setStatus(user, userId, 'inactive') };
  }

  @Post(':userId/activate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:manage')
  async activate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return { data: await this.users.setStatus(user, userId, 'active') };
  }
}
