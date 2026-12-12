import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AccessService } from '../access/access.service.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import type { AiQuotaService } from '../ai-engine/ai-quota.service.js';
import { RuleAiProvider } from '../ai-engine/providers/rule-ai.provider.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { AiUploadService } from './ai-upload.service.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '44444444-4444-4444-8444-444444444444';
const IMAGE_ID = '55555555-5555-4555-8555-555555555555';
const CATEGORY_ID = '66666666-6666-4666-8666-666666666666';

const USER: AuthUser = {
  sub: '77777777-7777-4777-8777-777777777777',
  tid: TENANT_A,
  perms: ['products:read', 'products:write'],
  ver: 1,
};

function makeHarness() {
  const product = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  };
  const productImage = {
    findFirst: vi.fn(),
  };
  const category = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  };
  const prisma = {
    product,
    productImage,
    category,
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ product, productImage, category }),
    ),
  };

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
    reserveSlot: vi.fn().mockResolvedValue(true),
    reserveSlotOrThrow: vi.fn().mockResolvedValue(undefined),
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
  );

  return {
    service,
    product,
    productImage,
    category,
    auditRecord,
    quotaMocks,
    assertCompanyPermission,
  };
}

describe('AiUploadService — AIU-02 image attribute extraction & confirmed apply', () => {
  it('throws 404 when product has no images', async () => {
    const { service, product, productImage } = makeHarness();
    product.findFirst.mockResolvedValue({
      id: PRODUCT_ID,
      name: 'Siyah Tişört',
      description: null,
      brand: null,
    });
    productImage.findFirst.mockResolvedValue(null);

    await expect(
      TenantContext.run(TENANT_A, () =>
        service.extractImageAttributes(USER, COMPANY_ID, {
          productId: PRODUCT_ID,
        }),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('extracts attributes, flags low confidence, logs audit without storageKey, and never mutates product', async () => {
    const { service, product, productImage, category, auditRecord, quotaMocks } =
      makeHarness();
    product.findFirst.mockResolvedValue({
      id: PRODUCT_ID,
      name: 'Özel Seri Ürün',
      description: 'Yeni',
      brand: null,
    });
    productImage.findFirst.mockResolvedValue({
      id: IMAGE_ID,
      storageKey: `tenants/${TENANT_A}/products/${PRODUCT_ID}/thumb.jpg`,
      contentType: 'image/jpeg',
      width: 240,
      height: 240,
      byteSize: 9000,
    });
    category.findMany.mockResolvedValue([{ id: CATEGORY_ID, name: 'Erkek Tişört' }]);

    const res = await TenantContext.run(TENANT_A, () =>
      service.extractImageAttributes(USER, COMPANY_ID, {
        productId: PRODUCT_ID,
        imageId: IMAGE_ID,
      }),
    );

    expect(res.data.lowConfidence).toBe(true);
    expect(res.data.reviewRequired).toBe(true);
    expect(JSON.stringify(res.data)).not.toContain('tenants/');
    expect(product.update).not.toHaveBeenCalled();
    expect(quotaMocks.reserveSlotOrThrow).toHaveBeenCalledTimes(1);
    expect(quotaMocks.recordUsage).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(auditRecord.mock.calls[0])).not.toContain('tenants/');
  });

  it('rejects cross-tenant storageKey reference in hints', async () => {
    const { service, product, productImage, category } = makeHarness();
    product.findFirst.mockResolvedValue({
      id: PRODUCT_ID,
      name: 'Siyah Pamuklu Tişört',
      description: null,
      brand: null,
    });
    productImage.findFirst.mockResolvedValue({
      id: IMAGE_ID,
      storageKey: `tenants/${TENANT_A}/products/${PRODUCT_ID}/img.jpg`,
      contentType: 'image/jpeg',
      width: 800,
      height: 800,
      byteSize: 50000,
    });
    category.findMany.mockResolvedValue([]);

    await expect(
      TenantContext.run(TENANT_A, () =>
        service.extractImageAttributes(USER, COMPANY_ID, {
          productId: PRODUCT_ID,
          hints: `tenants/${TENANT_B}/products/other.jpg`,
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('checks company permission BEFORE confirm:true validation in applyImageAttributes', async () => {
    const { service, product, assertCompanyPermission } = makeHarness();
    assertCompanyPermission.mockRejectedValueOnce(new ForbiddenException());

    await expect(
      TenantContext.run(TENANT_A, () =>
        service.applyImageAttributes(USER, COMPANY_ID, {
          productId: PRODUCT_ID,
          confirm: false,
          color: 'Siyah',
        }),
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      TenantContext.run(TENANT_A, () =>
        service.applyImageAttributes(USER, COMPANY_ID, {
          productId: PRODUCT_ID,
          confirm: false,
          color: 'Siyah',
        }),
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    expect(product.update).not.toHaveBeenCalled();
  });

  it('applies confirmed category, color and material with sanitization and audit', async () => {
    const { service, product, category, auditRecord } = makeHarness();
    product.findFirst.mockResolvedValue({
      id: PRODUCT_ID,
      categoryId: null,
      description: 'İlk açıklama',
    });
    category.findFirst.mockResolvedValue({ id: CATEGORY_ID });
    product.update.mockResolvedValue({
      id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      description: 'İlk açıklama\n\nÖzellikler: Renk: Siyah, Materyal: Pamuk',
    });

    const res = await TenantContext.run(TENANT_A, () =>
      service.applyImageAttributes(USER, COMPANY_ID, {
        productId: PRODUCT_ID,
        confirm: true,
        categoryId: CATEGORY_ID,
        color: 'Siyah <script>alert(1)</script>',
        material: 'Pamuk',
      }),
    );

    expect(res.data.categoryId).toBe(CATEGORY_ID);
    expect(res.data.appliedFields).toEqual(['categoryId', 'color', 'material']);
    expect(product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          categoryId: CATEGORY_ID,
          description: expect.not.stringContaining('<script>'),
        }),
      }),
    );
    expect(auditRecord).toHaveBeenCalledTimes(1);
  });
});
