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
import { BulkLimit } from '../rate-limit/bulk-limit.guard.js';
import {
  ImportSettlementsDto,
  ListSettlementsQuery,
  ReconciliationQuery,
  SyncSettlementsDto,
} from './settlements.dto.js';
import { SettlementsService } from './settlements.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('companies/:companyId/settlements')
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  sync(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: SyncSettlementsDto,
  ) {
    return this.settlements.syncFromChannel(user, companyId, dto);
  }

  @Post('import')
  @BulkLimit('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  importItems(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: ImportSettlementsDto,
  ) {
    return this.settlements.importItems(user, companyId, dto);
  }

  @Get()
  @RequirePermissions('orders:read')
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: ListSettlementsQuery,
  ) {
    return this.settlements.list(user, companyId, query);
  }

  @Get('reconciliation')
  @RequirePermissions('orders:read')
  reconciliation(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: ReconciliationQuery,
  ) {
    return this.settlements.reconcile(user, companyId, query);
  }
}
