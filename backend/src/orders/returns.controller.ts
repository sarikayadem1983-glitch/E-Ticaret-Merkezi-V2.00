import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { READ, WRITE } from './orders.service.js';
import {
  ApproveReturnDto,
  CreateReturnDto,
  ListReturnsQuery,
  RejectReturnDto,
} from './returns.dto.js';
import { ReturnsService } from './returns.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** SHP-01: manual returns. Restocking on approval also needs inventory:write (checked per company). */
@Controller()
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get('returns')
  @RequirePermissions(READ)
  list(@CurrentUser() user: AuthUser, @Query() q: ListReturnsQuery) {
    return this.returns.list(user, q);
  }

  @Get('returns/:id')
  @RequirePermissions(READ)
  get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.returns.get(user, id);
  }

  @Get('orders/:id/returns')
  @RequirePermissions(READ)
  forOrder(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.returns.forOrder(user, id);
  }

  @Post('orders/:id/returns')
  @RequirePermissions(WRITE)
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CreateReturnDto,
  ) {
    return this.returns.create(user, id, dto);
  }

  @Post('returns/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ApproveReturnDto,
  ) {
    return this.returns.approve(user, id, dto);
  }

  @Post('returns/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectReturnDto,
  ) {
    return this.returns.reject(user, id, dto);
  }
}
