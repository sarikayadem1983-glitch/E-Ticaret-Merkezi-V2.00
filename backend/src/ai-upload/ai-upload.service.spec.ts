import {
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { AccessService } from '../access/access.service.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import type { AiQuotaService } from '../ai-engine/ai-quota.service.js';
import { RuleAiProvider } from '../ai-engine/providers/rule-ai.provider.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import type { ImagesService } from '../catalog/images.service.js';
import type { ProductsService } from '../catalog/products.service.js';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { AiUploadService } from './ai-upload.service.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '44444444-4444-4444-8444-444444444444';
const IMAGE_ID = '55555555-5555-4555-8555-555555555555';

const USER: AuthUser = {
  sub: '77777777-7777-4777-8777-777777777777',
  tid: TENANT_A,
  perms: ['products:read', 'products:write'],
  ver: 1,
};

function makeHarness() {
  const current = {
    id: PRODUCT_ID,
    name: 'Ürün',
    description: 'İlk açıklama' as string | null,
    categoryId: null as string | null,
  };
  const products = {
    aiContexts: vi.fn(),
    categoryRefs: vi.fn().mockResolvedValue([]),
    applyAiContent: vi.fn(),
  };
  const patches: unknown[] = [];
  products.applyAiContent.mockImplementation(
    async (
      _user: unknown,
      _companyId: unknown,
      _productId: unknown,
      build: (
        c: typeof current,
        tx: unknown,
      ) => Promise<{ patch: unknown; finish: () => Promise<unknown> }>,
    ) => {
      const change = await build(current, {});
      patches.push(change.patch);
      return change.finish();
    },
  );
  const images = { readForAnalysis: vi.fn() };
  const prisma = {};

  const assertCompanyPermission = vi.fn().mockResolvedValue(undefined);
  const access = { assertCompanyPermission } as unknown as AccessService;

  const auditRecord = vi.fn().mockResolvedValue(undefined);
  const audit = { record: auditRecord } as unknown as AuditService;

  const quotaMocks = {
    getMonthlyLimit: vi.fn().mockReturnValue(100),
    getUsage: vi.fn().mockResolvedValue({
      period: '2026-12',
      limit: 100,
      requestsCount: 0,
      totalTokens: 0,
      totalCostKurus: 0,
      remainingRequests: 100,
    }),
    reserveSlot: vi.fn().mockResolvedValue({ reserved: true, period: '2026-12' }),
    reserveSlotOrThrow: vi.fn().mockResolvedValue('2026-12'),
    releaseSlot: vi.fn().mockResolvedValue(undefined),
    recordUsage: vi.fn().mockResolvedValue(undefined),
  };
  const quota = quotaMocks as unknown as AiQuotaService;
  const aiEngine = new AiEngineService(new RuleAiProvider(), quota);

  const service = new AiUploadService(
    prisma as unknown as TenantPrismaClient,
    access,
    audit,
    aiEngine,
    products as unknown as ProductsService,
    images as unknown as ImagesService,
  );

  return {
    service,
    current,
    products,
    images,
    patches,
    prisma,
    aiEngine,
    auditRecord,
    quotaMocks,
    assertCompanyPermission,
  };
}

const context = (name: string) => ({
  id: PRODUCT_ID,
  name,
  description: null,
  brandName: undefined,
  categoryName: undefined,
});
const image = async (size: number) => ({
  id: IMAGE_ID,
  bytes: await sharp({
    create: { width: size, height: size, channels: 3, background: '#111111' },
  })
    .jpeg()
    .toBuffer(),
  contentType: 'image/jpeg',
  width: size,
  height: size,
});

describe('AiUploadService — AIU-02 image attribute extraction & confirmed apply', () => {
  const apply = (
    service: AiUploadService,
    dto: { color?: string; material?: string; confirm?: boolean },
  ) =>
    TenantContext.run(TENANT_A, () =>
      service.applyImageAttributes(USER, COMPANY_ID, {
        productId: PRODUCT_ID,
        confirm: true,
        ...dto,
      }),
    );

  it('extracts from the image bytes, audits without internal keys, never writes', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue([context('Özel Seri Ürün')]);
    h.images.readForAnalysis.mockResolvedValue(await image(240));

    const res = await TenantContext.run(TENANT_A, () =>
      h.service.extractImageAttributes(USER, COMPANY_ID, {
        productId: PRODUCT_ID,
        imageId: IMAGE_ID,
      }),
    );

    // No color word in the text: it can only come from the pixels.
    expect(res.data.color.value).toBe('Siyah');
    expect(res.data.reviewRequired).toBe(true);
    expect(h.images.readForAnalysis).toHaveBeenCalledWith(
      USER,
      PRODUCT_ID,
      IMAGE_ID,
    );
    expect(h.products.applyAiContent).not.toHaveBeenCalled();
    expect(h.quotaMocks.recordUsage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.auditRecord.mock.calls[0])).not.toContain(
      'tenants/',
    );
  });

  it('rejects cross-tenant storageKey reference in hints', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue([context('Siyah Tişört')]);
    h.images.readForAnalysis.mockResolvedValue(await image(800));

    await expect(
      TenantContext.run(TENANT_A, () =>
        h.service.extractImageAttributes(USER, COMPANY_ID, {
          productId: PRODUCT_ID,
          hints: `tenants/${TENANT_B}/products/other.jpg`,
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('checks company permission BEFORE confirm:true validation', async () => {
    const h = makeHarness();
    h.assertCompanyPermission.mockRejectedValueOnce(new ForbiddenException());
    const dto = { confirm: false, color: 'Siyah' };

    await expect(apply(h.service, dto)).rejects.toThrow(ForbiddenException);
    await expect(apply(h.service, dto)).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(h.products.applyAiContent).not.toHaveBeenCalled();
  });

  it('is 404 for a product outside the company', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue([]);

    await expect(apply(h.service, { color: 'Siyah' })).rejects.toThrow(
      NotFoundException,
    );
    expect(h.products.applyAiContent).not.toHaveBeenCalled();
  });

  it('never cuts a long description and refuses when the line does not fit', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue([context('Ürün')]);
    h.current.description = 'a'.repeat(9_000);
    const res = await apply(h.service, { color: 'Siyah' });
    expect(res.data.description).toBe(
      `${'a'.repeat(9_000)}\n\nÖzellikler: Renk: Siyah`,
    );

    h.current.description = 'a'.repeat(9_997);
    await expect(apply(h.service, { color: 'Siyah' })).rejects.toMatchObject({
      response: { code: 'DESCRIPTION_TOO_LONG' },
    });
  });

  it('replaces its own block and keeps the value not sent again', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue([context('Ürün')]);
    h.current.description =
      'Metin\n\nÖzellikler: Renk: Siyah, Materyal: Pamuk';
    const res = await apply(h.service, {
      color: 'Mavi <script>x</script>',
    });
    expect(res.data.description).toMatch(
      /^Metin\n\nÖzellikler: Renk: Mavi.*, Materyal: Pamuk$/,
    );
    expect(res.data.description).not.toContain('<script>');
    expect(res.data.appliedFields).toEqual(['color']);
  });
});

describe('AiUploadService — AIU-03 bulk provider failures', () => {
  it('keeps finished suggestions, stops after three failures and audits', async () => {
    const h = makeHarness();
    h.products.aiContexts.mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => ({ ...context('Ürün'), id: `p${i}` })),
    );
    const ok = { title: 't', description: 'd', keywords: [], model: 'm' };
    const generate = vi
      .spyOn(h.aiEngine, 'tryGenerateMarketplaceSuggestion')
      .mockResolvedValueOnce(ok as never)
      .mockRejectedValue(new ServiceUnavailableException());
    Object.assign(h.prisma, {
      company: { findUnique: vi.fn().mockResolvedValue({ id: COMPANY_ID }) },
      aiProductSuggestion: {
        create: vi.fn().mockResolvedValue({
          id: 's1',
          createdAt: new Date(),
          appliedAt: null,
        }),
      },
    });

    const res = await TenantContext.run(TENANT_A, () =>
      h.service.bulkEnrich(USER, COMPANY_ID, { channel: 'trendyol' }),
    );

    expect(generate).toHaveBeenCalledTimes(4);
    expect(res.data.processedCount).toBe(1);
    expect(res.data.failedProductIds).toEqual(['p1', 'p2', 'p3']);
    expect(res.data.skippedProductIds).toEqual(['p4', 'p5']);
    expect(res.data.stoppedByProvider).toBe(true);
    expect(res.data.stoppedByQuota).toBe(false);
    expect(h.auditRecord).toHaveBeenCalledTimes(1);
  });
});
