import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { ORDER_PULL_KINDS, SyncService } from '../sync/sync.service.js';
import { DashboardService } from './dashboard.service.js';

const USER: AuthUser = {
  sub: '11111111-1111-4111-8111-111111111111',
  tid: '22222222-2222-4222-8222-222222222222',
  perms: ['orders:read', 'inventory:read', 'channels:manage'],
  ver: 1,
};

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';

function setupDashboard() {
  const prisma = {
    order: { count: vi.fn(() => Promise.resolve(7)) },
  };
  const access = {
    companyScope: vi.fn((_u: AuthUser, perm: string) => {
      if (perm === 'orders:read' || perm === 'inventory:read') {
        return Promise.resolve(null as string[] | null);
      }
      return Promise.resolve([] as string[]);
    }),
    hasTenantPermission: vi.fn(() => Promise.resolve(true)),
  };
  const reports = {
    sales: vi.fn(() =>
      Promise.resolve({
        meta: {
          totals: [{ currency: 'TRY', orders: 3, revenue: '450.00', returned: 0 }],
        },
      }),
    ),
  };
  const inventory = {
    lowStock: vi.fn(() =>
      Promise.resolve({
        data: [{ variantId: 'v1' }],
        meta: { outOfStock: 4 },
      }),
    ),
  };
  const sync = {
    failedCount: vi.fn(() => Promise.resolve(2)),
    lastOrderSyncAt: vi.fn(() =>
      Promise.resolve(new Date('2026-12-28T10:15:00.000Z') as Date | null),
    ),
  };

  const service = new DashboardService(
    prisma as never,
    access as never,
    reports as never,
    inventory as never,
    sync as never,
  );
  return { service, prisma, access, reports, inventory, sync };
}

describe('DashboardService.kpis', () => {
  it('returns outOfStock and lastOrderSyncAt alongside existing KPI fields', async () => {
    const { service, inventory, sync } = setupDashboard();

    const res = await service.kpis(USER, COMPANY_ID);

    expect(res.data).toMatchObject({
      pendingShipment: 7,
      lowStock: 1,
      outOfStock: 4,
      integrationErrors: 2,
      lastOrderSyncAt: '2026-12-28T10:15:00.000Z',
    });
    expect(inventory.lowStock).toHaveBeenCalledWith(USER, {
      company_id: COMPANY_ID,
    });
    expect(sync.lastOrderSyncAt).toHaveBeenCalledWith([COMPANY_ID]);
  });

  it('returns null for outOfStock and lastOrderSyncAt when permissions are missing or no sync exists', async () => {
    const { service, access, sync } = setupDashboard();
    access.companyScope.mockResolvedValue([]);
    access.hasTenantPermission.mockResolvedValue(false);

    const noPerms = await service.kpis(USER);
    expect(noPerms.data.lowStock).toBeNull();
    expect(noPerms.data.outOfStock).toBeNull();
    expect(noPerms.data.lastOrderSyncAt).toBeNull();
    expect(sync.lastOrderSyncAt).not.toHaveBeenCalled();

    access.companyScope.mockResolvedValue([COMPANY_ID]);
    sync.lastOrderSyncAt.mockResolvedValue(null);
    const noSync = await service.kpis(USER, COMPANY_ID);
    expect(noSync.data.lastOrderSyncAt).toBeNull();
    expect(sync.lastOrderSyncAt).toHaveBeenCalledWith([COMPANY_ID]);
  });
});

describe('SyncService.lastOrderSyncAt', () => {
  function setupSync() {
    const prisma = {
      syncJob: {
        findFirst: vi.fn(() =>
          Promise.resolve({ finishedAt: new Date('2026-12-28T09:00:00.000Z') } as {
            finishedAt: Date | null;
          } | null),
        ),
      },
    };
    const config = { get: vi.fn(() => 'false') };
    const service = new SyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      config as never,
    );
    return { service, prisma };
  }

  it('queries latest succeeded order-pull job across accessible companies', async () => {
    const { service, prisma } = setupSync();

    const dt = await service.lastOrderSyncAt([COMPANY_ID]);
    expect(dt).toEqual(new Date('2026-12-28T09:00:00.000Z'));
    expect(prisma.syncJob.findFirst).toHaveBeenCalledWith({
      where: {
        kind: { in: [...ORDER_PULL_KINDS] },
        status: 'succeeded',
        finishedAt: { not: null },
        companyId: { in: [COMPANY_ID] },
      },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    });
  });

  it('returns null without querying when companyIds is empty', async () => {
    const { service, prisma } = setupSync();

    expect(await service.lastOrderSyncAt([])).toBeNull();
    expect(prisma.syncJob.findFirst).not.toHaveBeenCalled();
  });
});
