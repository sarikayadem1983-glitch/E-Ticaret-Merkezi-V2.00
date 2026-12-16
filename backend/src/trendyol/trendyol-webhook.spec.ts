import {
  webhookConfig,
  webhookKey,
  webhookKeyMatches,
  webhookPath,
} from './trendyol-webhook-key.js';
import { TrendyolWebhookService } from './trendyol-webhook.service.js';

const secret = 'k'.repeat(16) + '0123456789abcdef';
const tenant = '11111111-1111-4111-8111-111111111111';
const account = '22222222-2222-4222-8222-222222222222';

describe('INT-04 webhook key', () => {
  it('matches only its own tenant and account', () => {
    const key = webhookKey(secret, tenant, account);
    expect(webhookKeyMatches(secret, tenant, account, key)).toBe(true);
    expect(webhookKeyMatches(secret, account, tenant, key)).toBe(false);
    expect(webhookKeyMatches(secret, tenant, account, undefined)).toBe(false);
    expect(webhookKeyMatches(secret, tenant, account, `${key}x`)).toBe(false);
  });

  it('is off without an https address and a long secret', () => {
    expect(webhookConfig({})).toBeNull();
    expect(
      webhookConfig({
        PUBLIC_WEBHOOK_BASE_URL: 'http://a.test',
        WEBHOOK_SECRET: secret,
      }),
    ).toBeNull();
    expect(
      webhookConfig({
        PUBLIC_WEBHOOK_BASE_URL: 'https://a.test',
        WEBHOOK_SECRET: 'short',
      }),
    ).toBeNull();
  });

  it('keeps the marketplace name out of the address', () => {
    expect(webhookPath(tenant, account).toLowerCase()).not.toContain(
      'trendyol',
    );
  });
});

describe('INT-04 pull request', () => {
  const build = (over: {
    live?: boolean;
    account?: object | null;
    module?: boolean;
    status?: string;
    company?: boolean;
  }) => {
    const startForAccount = vi.fn().mockResolvedValue({ status: over.status });
    const service = new TrendyolWebhookService(
      { liveCallsAllowed: over.live ?? true, startForAccount } as never,
      {
        activeAccount: vi
          .fn()
          .mockResolvedValue(
            over.account === undefined
              ? { channel: 'trendyol', companyId: 'c' }
              : over.account,
          ),
      } as never,
      {
        isActive: vi.fn().mockResolvedValue(true),
        hasModule: vi.fn().mockResolvedValue(over.module ?? true),
      } as never,
      {
        activeByIds: vi
          .fn()
          .mockResolvedValue((over.company ?? true) ? [{ id: 'c' }] : []),
      } as never,
      {} as never,
    );
    return { service, startForAccount };
  };

  it('queues one pull per minute that runs after the minute closes', async () => {
    const { service, startForAccount } = build({});
    await service.requestPull(tenant, account, 150_000);
    expect(startForAccount.mock.calls[0][0]).toMatchObject({
      idempotencyKey: 'webhook:2',
      delayMs: 35_000,
    });
  });

  it('asks for a resend when the minute has no job that will run', async () => {
    const { service } = build({ status: 'failed' });
    await expect(service.requestPull(tenant, account)).rejects.toThrow();
  });

  it('does nothing while live calls are off', async () => {
    const { service, startForAccount } = build({ live: false });
    await service.requestPull(tenant, account);
    expect(startForAccount).not.toHaveBeenCalled();
  });

  it.each([
    { account: null },
    { account: { channel: 'hepsiburada', companyId: 'c' } },
    { module: false },
    { company: false },
  ])('refuses %o', async (over) => {
    const { service, startForAccount } = build(over);
    await expect(service.requestPull(tenant, account)).rejects.toThrow();
    expect(startForAccount).not.toHaveBeenCalled();
  });
});
