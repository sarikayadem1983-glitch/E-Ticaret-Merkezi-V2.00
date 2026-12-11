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
import {
  CreateCampaignDto,
  ListCampaignsQuery,
  ReconcileCampaignsDto,
} from './campaigns.dto.js';
import { CampaignsService } from './campaigns.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller()
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Post('companies/:companyId/campaigns')
  @RequirePermissions('products:write')
  create(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: CreateCampaignDto,
  ) {
    return this.campaigns.create(user, companyId, dto);
  }

  @Get('companies/:companyId/campaigns')
  @RequirePermissions('products:read')
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: ListCampaignsQuery,
  ) {
    return this.campaigns.list(user, companyId, query);
  }

  @Post('companies/:companyId/campaigns/reconcile')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  reconcile(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: ReconcileCampaignsDto,
  ) {
    return this.campaigns.reconcile(
      user,
      companyId,
      dto.asOf ? new Date(dto.asOf) : new Date(),
    );
  }

  @Get('campaigns/:id')
  @RequirePermissions('products:read')
  getById(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.campaigns.getById(user, id);
  }

  @Post('campaigns/:id/activate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  activate(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.campaigns.activate(user, id);
  }

  @Post('campaigns/:id/revert')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  revert(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.campaigns.revert(user, id);
  }
}
