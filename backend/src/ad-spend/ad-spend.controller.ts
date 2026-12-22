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
import { ImportAdSpendDto, ListAdSpendQuery } from './ad-spend.dto.js';
import { AdSpendService } from './ad-spend.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('companies/:companyId/ad-spend')
export class AdSpendController {
  constructor(private readonly adSpend: AdSpendService) {}

  @Post('import')
  @BulkLimit('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  import(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: ImportAdSpendDto,
  ) {
    return this.adSpend.import(user, companyId, dto);
  }

  @Get()
  @RequirePermissions('products:read')
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: ListAdSpendQuery,
  ) {
    return this.adSpend.list(user, companyId, query);
  }
}
