import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { SyncService } from '../sync/sync.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { TRENDYOL_ORDERS_PULL } from './trendyol-orders.sync.js';

const WINDOW_MS = 60_000;
/** Lets the marketplace API show what it has just announced. */
const SETTLE_MS = 5_000;

@Injectable()
export class TrendyolWebhookService {
  constructor(
    private readonly sync: SyncService,
    private readonly channels: ChannelsService,
    private readonly tenants: TenantsService,
    private readonly companies: CompaniesService,
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
  ) {}

  /**
   * Call only after the key matched. One pull per account and minute, run just
   * after that minute closes, so it sees every event received during it.
   */
  async requestPull(
    tenantId: string,
    accountId: string,
    now = Date.now(),
  ): Promise<void> {
    await TenantContext.run(tenantId, async () => {
      const account = await this.channels.activeAccount(accountId);
      if (
        !account ||
        account.channel !== 'trendyol' ||
        !(await this.tenants.isActive(this.prisma, tenantId)) ||
        !(await this.tenants.hasModule(this.prisma, tenantId, 'trendyol')) ||
        (await this.companies.activeByIds([account.companyId])).length === 0
      ) {
        throw new NotFoundException();
      }
      // Calls switched off: acknowledge, so the marketplace does not retry.
      if (!this.sync.liveCallsAllowed) return;
      const bucket = Math.floor(now / WINDOW_MS);
      const job = await this.sync.startForAccount({
        companyId: account.companyId,
        channelAccountId: accountId,
        kind: TRENDYOL_ORDERS_PULL,
        payload: { days: 1 },
        idempotencyKey: `webhook:${bucket}`,
        delayMs: (bucket + 1) * WINDOW_MS - now + SETTLE_MS,
      });
      // Nothing will run for this minute: make the marketplace send it again.
      if (job.status === 'failed') throw new ServiceUnavailableException();
    });
  }
}
