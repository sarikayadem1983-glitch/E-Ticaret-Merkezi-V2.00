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
import { AMAZON_LISTINGS_PULL } from './amazon.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@RequireModule('amazon')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/amazon')
export class AmazonController {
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
        kind: AMAZON_LISTINGS_PULL,
        payload: {},
        idempotencyKey:
          'amazon-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }
}
