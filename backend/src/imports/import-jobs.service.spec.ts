import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ProductsService } from '../catalog/products.service.js';
import { RequestContext } from '../common/request-context.js';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import type { QueueService } from '../queue/queue.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { ImportJobsService } from './import-jobs.service.js';
import type { ImportsService } from './imports.service.js';
import type { MembershipsRepository } from '../memberships/memberships.repository.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const JOB = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'a'.repeat(64);
const H = 'urun_adi;sku;barkod;kdv_orani;liste_fiyati;para_birimi';
const CSV = [
  H,
  'A;S-1;;20;10;TRY',
  'B;S-2;;20;10;TRY',
  'C;S-3;;20;10;TRY',
].join('\n');

function setup(opts: {
  processed?: number;
  taken?: string[];
  create?: (sku: string) => Promise<unknown>;
  ownershipLost?: boolean;
  /** The importer becomes unusable after this many create() calls. */
  deactivateAt?: number;
  leaseHeld?: boolean;
}) {
  const updates: Record<string, unknown>[] = [];
  const prisma = {
    importJob: {
      findFirst: vi.fn().mockResolvedValue({
        companyId: 'c',
        createdBy: USER,
        csv: CSV,
        processed: opts.processed ?? 0,
        created: 0,
        skipped: 0,
        errors: [],
      }),
      updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (opts.leaseHeld && 'lease' in data && data.lease !== null) {
          return { count: 0 };
        }
        updates.push(data);
        const lost = opts.ownershipLost && 'processed' in data;
        return { count: lost ? 0 : 1 };
      }),
    },
  };
  const actors: string[] = [];
  const products = {
    takenIdentifiers: vi.fn(async (skus: string[]) => ({
      skus: new Set(
        skus.filter((s) => opts.taken?.includes(s)).map((s) => s.toLowerCase()),
      ),
      barcodes: new Set<string>(),
    })),
    create: vi.fn(
      async (user: { sub: string }, dto: { variants: { sku: string }[] }) => {
        actors.push(`${user.sub}/${RequestContext.get().userId}`);
        return (opts.create ?? (async () => ({ data: { id: 'p' } })))(
          dto.variants[0].sku,
        );
      },
    ),
  };
  const memberships = {
    sessionState: vi.fn(async () => ({
      usable:
        !opts.deactivateAt ||
        products.create.mock.calls.length < opts.deactivateAt,
      authVersion: 1,
    })),
  };
  const svc = new ImportJobsService(
    prisma as unknown as TenantPrismaClient,
    { register: vi.fn() } as unknown as QueueService,
    {} as ImportsService,
    products as unknown as ProductsService,
    memberships as unknown as MembershipsRepository,
    {} as never,
  );
  const run = () =>
    TenantContext.run(TENANT, () =>
      svc.run(
        { importJobId: JOB },
        { tenantId: TENANT, jobId: TOKEN, attempt: 1 },
      ),
    );
  const progress = () => updates.find((u) => 'processed' in u);
  const last = () => updates[updates.length - 1];
  return { run, svc, prisma, products, updates, actors, progress, last };
}

describe('ImportJobsService worker (IMP-02)', () => {
  it('creates every product as the importer, who is also the audit actor', async () => {
    const t = setup({});
    await t.run();
    expect(t.products.create).toHaveBeenCalledTimes(3);
    expect(t.actors).toEqual(Array(3).fill(`${USER}/${USER}`));
    expect(t.progress()).toMatchObject({
      processed: 3,
      created: 3,
      skipped: 0,
    });
    expect(t.last()).toMatchObject({ status: 'succeeded', errorCode: null });
  });

  it('only runs the row it owns (status and run token in the query)', async () => {
    const t = setup({});
    t.prisma.importJob.findFirst.mockResolvedValueOnce(null);
    await t.run();
    expect(t.prisma.importJob.findFirst.mock.calls[0][0].where).toMatchObject({
      id: JOB,
      runToken: TOKEN,
      status: { in: ['queued', 'running'] },
    });
    expect(t.products.create).not.toHaveBeenCalled();
    expect(t.updates).toEqual([]);
  });

  it('resumes from the cursor and skips a product created just before a crash', async () => {
    const t = setup({ processed: 1, taken: ['S-2'] });
    await t.run();
    expect(t.products.create).toHaveBeenCalledTimes(1);
    expect(t.progress()).toMatchObject({
      processed: 3,
      created: 1,
      skipped: 1,
    });
  });

  it('stops with IMPORT_FORBIDDEN when the importer loses the role mid-run', async () => {
    const t = setup({
      create: async (sku) => {
        if (sku === 'S-2') throw new ForbiddenException('Yetki yok');
        return {};
      },
    });
    await t.run();
    expect(t.products.create).toHaveBeenCalledTimes(2);
    expect(t.progress()).toMatchObject({ processed: 1, created: 1 });
    expect(t.last()).toMatchObject({
      status: 'failed',
      errorCode: 'IMPORT_FORBIDDEN',
    });
  });

  it('records a row error and continues on other failures', async () => {
    const t = setup({
      create: async (sku) => {
        if (sku === 'S-2') throw new ConflictException('SKU alındı');
        return {};
      },
    });
    await t.run();
    expect(t.progress()).toMatchObject({
      processed: 3,
      created: 2,
      errors: [{ row: 3, column: null, message: 'SKU alındı' }],
    });
    expect(t.last()).toMatchObject({ status: 'succeeded' });
  });

  it('does not finish a row whose ownership moved to another queue job', async () => {
    const t = setup({ ownershipLost: true });
    await t.run();
    expect(t.updates.some((u) => u.status === 'succeeded')).toBe(false);
  });

  it('stops with IMPORT_FORBIDDEN when the importer is deactivated mid-run (roles kept)', async () => {
    const t = setup({ deactivateAt: 1 });
    await t.run();
    expect(t.products.create).toHaveBeenCalledTimes(1);
    expect(t.last()).toMatchObject({
      status: 'failed',
      errorCode: 'IMPORT_FORBIDDEN',
    });
  });

  it('lets the queue retry infrastructure errors instead of recording a row error', async () => {
    const t = setup({
      create: async (sku) => {
        if (sku === 'S-2')
          throw new Error(
            'Invalid `prisma.product.create()` invocation: column "x"',
          );
        return {};
      },
    });
    await expect(t.run()).rejects.toThrow();
    expect(t.progress()).toMatchObject({
      processed: 1,
      created: 1,
      errors: [],
    });
    expect(t.updates.some((u) => u.status === 'succeeded')).toBe(false);
  });

  it('does not run while another worker holds the lease', async () => {
    const t = setup({ leaseHeld: true });
    await expect(t.run()).rejects.toThrow('IMPORT_LEASE_HELD');
    expect(t.products.create).not.toHaveBeenCalled();
  });

  it('waits for a held lease to expire instead of spending an attempt', async () => {
    const t = setup({ leaseHeld: true });
    const until = new Date(Date.now() + 60_000);
    t.prisma.importJob.findFirst
      .mockResolvedValueOnce({
        companyId: 'c',
        createdBy: USER,
        csv: CSV,
        processed: 0,
        created: 0,
        skipped: 0,
        errors: [],
      })
      .mockResolvedValueOnce({ leaseUntil: until });
    const defer = vi.fn(async () => {
      throw new Error('DELAYED');
    });
    await expect(
      TenantContext.run(TENANT, () =>
        t.svc.run(
          { importJobId: JOB },
          { tenantId: TENANT, jobId: TOKEN, attempt: 1, defer },
        ),
      ),
    ).rejects.toThrow('DELAYED');
    const waited = (defer.mock.calls[0] as unknown as [number])[0];
    expect(waited).toBeGreaterThan(55_000);
    expect(t.products.create).not.toHaveBeenCalled();
  });

  it('clears the stored file and the lease when the import succeeds', async () => {
    const t = setup({});
    await t.run();
    expect(t.last()).toMatchObject({ csv: '', lease: null, leaseUntil: null });
  });
});

describe('errorText', () => {
  it('never exposes non-HTTP error messages and truncates HTTP ones', async () => {
    const { errorText } = await import('./imports.service.js');
    expect(errorText(new Error('SELECT secret FROM users'))).toBe(
      'Beklenmeyen hata',
    );
    expect(errorText(new ConflictException('x'.repeat(500)))).toHaveLength(300);
  });
});
