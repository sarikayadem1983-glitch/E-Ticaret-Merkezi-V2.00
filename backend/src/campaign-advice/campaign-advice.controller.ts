import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { CampaignAdviceQuery } from './campaign-advice.dto.js';
import { CampaignAdviceService } from './campaign-advice.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** CMP-03: read-only advice. There is deliberately no write endpoint in this module. */
@Controller('companies/:companyId/campaign-advice')
export class CampaignAdviceController {
  constructor(private readonly advice: CampaignAdviceService) {}

  @Get()
  @RequirePermissions('orders:read', 'products:write')
  get(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: CampaignAdviceQuery,
  ) {
    return this.advice.advise(user, companyId, query);
  }
}
