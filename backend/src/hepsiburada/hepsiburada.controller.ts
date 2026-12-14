import {
  Controller,
  Post,
  Param,
  HttpStatus,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { MANAGE } from '../channels/channels.service.js';
import { SyncService } from '../sync/sync.service.js';
import { kinds } from './hepsiburada.sync.js';
const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
@RequireModule('hepsiburada')
@RequirePermissions(MANAGE)
@Controller('companies/:companyId/channel-accounts/:accountId/hepsiburada')
export class HepsiburadaController {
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
        kind: kinds.listings,
        payload: {},
        idempotencyKey: 'hb-listings:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }
  @Post('catalog-match')
  @HttpCode(HttpStatus.ACCEPTED)
  async catalog(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) channelAccountId: string,
  ) {
    return {
      data: await this.sync.start(user, {
        companyId,
        channelAccountId,
        kind: kinds.catalog,
        payload: {},
        idempotencyKey: 'hb-catalog:' + new Date().toISOString().slice(0, 16),
      }),
    };
  }
}
