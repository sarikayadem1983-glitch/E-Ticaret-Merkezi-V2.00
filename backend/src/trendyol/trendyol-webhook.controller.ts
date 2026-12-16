import {
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  Public,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService, MANAGE } from '../channels/channels.service.js';
import { ipBucket } from '../rate-limit/client-key.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import {
  webhookConfig,
  webhookKey,
  webhookKeyMatches,
  webhookPath,
} from './trendyol-webhook-key.js';
import { TrendyolWebhookService } from './trendyol-webhook.service.js';

const VALID_PER_IP = { limit: 3000, windowMs: 60_000 };
const INVALID_PER_IP = { limit: 30, windowMs: 60_000 };

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/**
 * INT-04. Unauthenticated by session: the marketplace calls it. The body is
 * never read into the system; a valid call only asks for an order pull from the
 * marketplace API, so a forged or replayed body changes nothing. Without
 * PUBLIC_WEBHOOK_BASE_URL + WEBHOOK_SECRET the route does not exist (404).
 */
@Public()
@Controller('public/webhooks/ty')
export class TrendyolWebhookController {
  constructor(
    private readonly webhooks: TrendyolWebhookService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Post(':tenantId/:accountId')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('tenantId', uuid) tenantId: string,
    @Param('accountId', uuid) accountId: string,
    @Headers('x-api-key') key: string | undefined,
    @Ip() ip: string,
  ) {
    const config = webhookConfig(process.env);
    if (!config) throw new NotFoundException();
    const valid = webhookKeyMatches(config.secret, tenantId, accountId, key);
    await this.limiter.hit(
      `webhook:${valid ? 'ok' : 'bad'}:${ipBucket(ip)}`,
      valid ? VALID_PER_IP : INVALID_PER_IP,
    );
    if (!valid) throw new UnauthorizedException();
    await this.webhooks.requestPull(tenantId, accountId);
    return { data: { received: true } };
  }
}

/** The address and key the store owner registers at the marketplace. */
@Controller('companies/:companyId/channel-accounts/:accountId/webhook')
export class TrendyolWebhookSettingsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  @RequirePermissions(MANAGE)
  async settings(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    const { data: account } = await this.channels.get(
      user,
      companyId,
      accountId,
    );
    const config = webhookConfig(process.env);
    if (!config || account.channel !== 'trendyol') {
      throw new NotFoundException();
    }
    await this.channels.assertPortal(account.channel);
    return {
      data: {
        url: config.baseUrl + webhookPath(user.tid, accountId),
        authenticationType: 'API_KEY',
        apiKey: webhookKey(config.secret, user.tid, accountId),
      },
    };
  }
}
