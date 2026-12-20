import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { MANAGE } from '../channels/channels.service.js';
import { SyncService } from '../sync/sync.service.js';
import { N11_LISTINGS_PULL } from './n11.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@RequireModule('n11')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/n11')
export class N11Controller {
  constructor(private readonly sync: SyncService) {}

  @Post('listings-pull')
  @HttpCode(HttpStatus.ACCEPTED)
  async listings(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
  ) {
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: N11_LISTINGS_PULL,
        payload: {},
        idempotencyKey: 'n11-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }
}
