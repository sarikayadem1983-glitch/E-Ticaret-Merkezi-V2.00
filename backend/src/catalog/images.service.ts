import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import type { PrismaTx } from '../database/prisma.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { StorageService } from '../storage/storage.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { conflict, notFound, unavailable } from './catalog.errors.js';
import { CatalogRepository } from './catalog.repository.js';
import { catalogWrite, MODULE } from './catalog.tx.js';
import { MAX_IMAGES_PER_PRODUCT, processImage } from './image-processing.js';
import {
  checkTrendyolImages,
  TRENDYOL_IMAGE,
  toTrendyolDerivative,
} from './image-rules.js';
import { ProductsService } from './products.service.js';

const UPLOADS_PER_USER = { limit: 60, windowMs: 60_000 };
const DERIVATIVES_PER_USER = { limit: 60, windowMs: 60_000 };
const ANALYSES_PER_USER = { limit: 30, windowMs: 60_000 };

const sha256Hex = (input: Buffer) =>
  createHash('sha256').update(input).digest('hex');

/** `…/<uuid>.<ext>` → `…/trendyol/<uuid>.jpg` (IMG-02). */
const derivativeKey = (key: string) =>
  key.replace(/\/([^/.]+)(\.[^/.]+)?$/, '/trendyol/$1.jpg');

const FIELDS = {
  id: true,
  productId: true,
  variantId: true,
  storageKey: true,
  contentType: true,
  width: true,
  height: true,
  byteSize: true,
  position: true,
  createdAt: true,
} satisfies Prisma.ProductImageSelect;

type Row = Prisma.ProductImageGetPayload<{ select: typeof FIELDS }>;

/** Audit shape: the internal storage path stays out of the log. */
const audited = ({ storageKey: _key, ...row }: Row) => row;

/** Product images (IMG-01). Permissions are the product's; objects live under the tenant prefix. */
@Injectable()
export class ImagesService {
  private readonly logger = new Logger(ImagesService.name);

  constructor(
    private readonly repository: CatalogRepository,
    private readonly products: ProductsService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiterService,
  ) {}

  private rows(
    productId: string,
    db: PrismaTx = this.repository.prisma,
  ): Promise<Row[]> {
    return db.productImage.findMany({
      where: { productId, deletedAt: null },
      select: FIELDS,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async find(productId: string, id: string, tx: PrismaTx) {
    const row = await tx.productImage.findFirst({
      where: { id, productId, deletedAt: null },
      select: FIELDS,
    });
    if (!row) throw notFound('Görsel bulunamadı');
    return row;
  }

  private findByHash(
    productId: string,
    variantId: string | null,
    contentSha256: string,
    tx: PrismaTx,
  ): Promise<Row | null> {
    return tx.productImage.findFirst({
      where: { productId, variantId, deletedAt: null, contentSha256 },
      select: FIELDS,
      orderBy: { createdAt: 'asc' },
    });
  }

  /** API shape: a short-lived signed URL instead of the storage key. */
  private async shape({ storageKey, ...row }: Row) {
    const tenantId = TenantContext.requireTenantId();
    return { ...row, url: await this.storage.signedUrl(tenantId, storageKey) };
  }

  private async listed(productId: string) {
    const rows = await this.rows(productId);
    return { data: await Promise.all(rows.map((r) => this.shape(r))) };
  }

  async list(user: AuthUser, productId: string) {
    await this.products.get(user, productId);
    return this.listed(productId);
  }

  /** IMG-02: what Trendyol would refuse or degrade, shown before listing. */
  async compliance(user: AuthUser, productId: string) {
    const { data: product } = await this.products.get(user, productId);
    const issues = checkTrendyolImages(
      await this.rows(productId),
      product.variants,
    );
    return {
      data: {
        channel: 'trendyol',
        ready: !issues.some((i) => i.severity === 'error'),
        issues,
      },
    };
  }

  /** IMG-02: checks before any decoding work. */
  async derivativeSource(
    user: AuthUser,
    productId: string,
    imageId: string,
  ): Promise<string> {
    this.storage.assertEnabled();
    await this.limiter.hit(
      `image-derivative:${user.tid}:${user.sub}`,
      DERIVATIVES_PER_USER,
    );
    return catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      return (await this.find(productId, imageId, tx)).storageKey;
    });
  }

  /**
   * INT-TY-01b-2: live images of the products in display order, with the
   * variant each one belongs to (null = the whole product). No user check.
   */
  listingImages(productIds: string[]) {
    return this.repository.prisma.productImage.findMany({
      where: { productId: { in: productIds }, deletedAt: null },
      select: { id: true, productId: true, variantId: true },
      orderBy: { position: 'asc' },
    });
  }

  /**
   * INT-TY-01b-2: the Trendyol-sized JPEG of one live image of the current
   * tenant, for the public listing address. Built once, then read back.
   */
  async listingJpeg(imageId: string): Promise<Buffer> {
    this.storage.assertEnabled();
    const tenantId = TenantContext.requireTenantId();
    const row = await this.repository.prisma.productImage.findFirst({
      where: {
        id: imageId,
        deletedAt: null,
        product: { deletedAt: null },
      },
      select: { storageKey: true },
    });
    if (!row) throw notFound('Görsel bulunamadı');
    const key = derivativeKey(row.storageKey);
    try {
      return await this.storage.get(tenantId, key);
    } catch {
      const body = await toTrendyolDerivative(
        await this.storage.get(tenantId, row.storageKey),
      );
      await this.storage.putAt(tenantId, key, body, 'image/jpeg');
      return body;
    }
  }

  /** IMG-02: built on request under a fixed key, so repeating it overwrites. */
  async derivative(storageKey: string) {
    const tenantId = TenantContext.requireTenantId();
    const body = await toTrendyolDerivative(
      await this.storage.get(tenantId, storageKey),
    );
    const key = derivativeKey(storageKey);
    await this.storage.putAt(tenantId, key, body, 'image/jpeg');
    const { width, height } = TRENDYOL_IMAGE;
    return {
      data: {
        url: await this.storage.signedUrl(tenantId, key),
        width,
        height,
      },
    };
  }

  /**
   * For ai-upload (AIU-02): the bytes of one image of a product the member may
   * change. The storage key never leaves this module. Limited per user, because
   * the bytes are read before ai-engine checks the monthly quota (R-38).
   */
  async readForAnalysis(user: AuthUser, productId: string, imageId?: string) {
    this.storage.assertEnabled();
    await this.limiter.hit(
      `image-analysis:${user.tid}:${user.sub}`,
      ANALYSES_PER_USER,
    );
    const row = await catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      if (imageId) return this.find(productId, imageId, tx);
      const [primary] = await this.rows(productId, tx);
      if (!primary) throw notFound('Ürün görseli bulunamadı');
      return primary;
    });
    const bytes = await this.storage.get(
      TenantContext.requireTenantId(),
      row.storageKey,
    );
    const { id, contentType, width, height } = row;
    return { id, bytes, contentType, width, height };
  }

  private async assertVariant(
    productId: string,
    variantId: string | null | undefined,
    tx: PrismaTx,
  ) {
    if (!variantId) return;
    if (!(await this.repository.findVariant(productId, variantId, tx))) {
      throw notFound('Varyant bulunamadı');
    }
  }

  private async assertRoom(productId: string, tx: PrismaTx): Promise<Row[]> {
    const rows = await this.rows(productId, tx);
    if (rows.length >= MAX_IMAGES_PER_PRODUCT) {
      throw this.imageLimit();
    }
    return rows;
  }

  private imageLimit() {
    return conflict(
      'IMAGE_LIMIT',
      `Bir ürüne en çok ${MAX_IMAGES_PER_PRODUCT} görsel eklenebilir`,
    );
  }

  private record(
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    entityId: string,
    before: unknown,
    after: unknown,
    tx: PrismaTx,
  ) {
    return this.audit.record(
      {
        action,
        module: MODULE,
        entityType: 'ProductImage',
        entityId,
        before,
        after,
      },
      tx,
    );
  }

  /** Everything that can refuse an upload without its bytes. The image limit needs them: see `upload`. */
  async assertUploadable(
    user: AuthUser,
    productId: string,
    variantId?: string,
  ): Promise<void> {
    this.storage.assertEnabled();
    await this.limiter.hit(
      `image-upload:${user.tid}:${user.sub}`,
      UPLOADS_PER_USER,
    );
    await catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      await this.assertVariant(productId, variantId, tx);
    });
  }

  async upload(
    user: AuthUser,
    productId: string,
    variantId: string | undefined,
    input: Buffer,
  ) {
    const tenantId = TenantContext.requireTenantId();
    const contentSha256 = sha256Hex(input);
    // A full product refuses a new file before any decoding, but still answers a repeated one.
    // Count first: the row that filled the product is then visible to the hash lookup.
    const db = this.repository.prisma;
    if (
      (await this.rows(productId, db)).length >= MAX_IMAGES_PER_PRODUCT &&
      !(await this.findByHash(productId, variantId ?? null, contentSha256, db))
    ) {
      throw this.imageLimit();
    }
    const image = await processImage(input);
    const storageKey = await this.storage.put(
      tenantId,
      ['products', productId],
      image.body,
      image.contentType,
      image.extension,
    );
    let result: { row: Row; reused: boolean };
    try {
      result = await catalogWrite(this.repository.prisma, async (tx) => {
        // Again: permissions, variant and count may have changed during the upload.
        const product = await this.products.accessible(
          user,
          productId,
          true,
          tx,
        );
        await this.assertVariant(productId, variantId, tx);
        const duplicate = await this.findByHash(
          productId,
          variantId ?? null,
          contentSha256,
          tx,
        );
        if (duplicate) return { row: duplicate, reused: true };
        const existing = await this.assertRoom(productId, tx);
        const created = await tx.productImage.create({
          data: {
            tenantId,
            companyId: product.companyId,
            productId,
            variantId: variantId ?? null,
            storageKey,
            contentType: image.contentType,
            width: image.width,
            height: image.height,
            byteSize: image.body.byteLength,
            contentSha256,
            position: (existing.at(-1)?.position ?? -1) + 1,
          },
          select: FIELDS,
        });
        await this.record(
          'CREATE',
          created.id,
          undefined,
          audited(created),
          tx,
        );
        return { row: created, reused: false };
      });
    } catch (error) {
      await this.discard(tenantId, storageKey);
      throw error;
    }
    if (result.reused) await this.discard(tenantId, storageKey);
    return { data: await this.shape(result.row) };
  }

  /** Channel import: does the product already have a live image? No user check. */
  async hasImages(productId: string): Promise<boolean> {
    return (
      (await this.repository.prisma.productImage.count({
        where: { productId, deletedAt: null },
      })) > 0
    );
  }

  /**
   * Channel import (Trendyol product import): stores one downloaded image on a
   * product of `companyId` (tenant from the request context). No user check:
   * the sync job's starter had channels:manage and products:write. Same
   * re-encoding, storage prefix, limit and audit as `upload`. Returns false
   * when the product already had the same file, so nothing was added.
   */
  async addFromChannel(
    companyId: string,
    productId: string,
    input: Buffer,
    actorUserId: string | null,
  ): Promise<boolean> {
    this.storage.assertEnabled();
    const tenantId = TenantContext.requireTenantId();
    const image = await processImage(input);
    const contentSha256 = sha256Hex(input);
    const storageKey = await this.storage.put(
      tenantId,
      ['products', productId],
      image.body,
      image.contentType,
      image.extension,
    );
    let reused: boolean;
    try {
      reused = await catalogWrite(this.repository.prisma, async (tx) => {
        const product = await tx.product.findFirst({
          where: { id: productId, companyId, deletedAt: null },
          select: { id: true, companyId: true },
        });
        if (!product) throw notFound('Ürün bulunamadı');
        const duplicate = await this.findByHash(
          productId,
          null,
          contentSha256,
          tx,
        );
        if (duplicate) return true;
        const existing = await this.assertRoom(productId, tx);
        const created = await tx.productImage.create({
          data: {
            tenantId,
            companyId: product.companyId,
            productId,
            variantId: null,
            storageKey,
            contentType: image.contentType,
            width: image.width,
            height: image.height,
            byteSize: image.body.byteLength,
            contentSha256,
            position: (existing.at(-1)?.position ?? -1) + 1,
          },
          select: FIELDS,
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: MODULE,
            entityType: 'ProductImage',
            entityId: created.id,
            after: audited(created),
            actorUserId,
          },
          tx,
        );
        return false;
      });
    } catch (error) {
      await this.discard(tenantId, storageKey);
      throw error;
    }
    if (reused) await this.discard(tenantId, storageKey);
    return !reused;
  }

  /** The new order must name every current image exactly once (stale lists are refused). */
  async reorder(user: AuthUser, productId: string, imageIds: string[]) {
    await catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      const byId = new Map(
        (await this.rows(productId, tx)).map((r) => [r.id, r]),
      );
      const rows = imageIds.map((id) => byId.get(id));
      if (byId.size !== rows.length) throw this.orderMismatch();
      for (const [position, before] of rows.entries()) {
        if (!before) throw this.orderMismatch();
        if (before.position === position) continue;
        await tx.productImage.update({
          where: { id: before.id },
          data: { position },
        });
        await this.record(
          'UPDATE',
          before.id,
          { position: before.position },
          { position },
          tx,
        );
      }
    });
    return this.listed(productId);
  }

  private orderMismatch() {
    return unavailable(
      'IMAGE_ORDER_MISMATCH',
      'Sıralama ürünün güncel görselleriyle eşleşmiyor',
    );
  }

  async bind(
    user: AuthUser,
    productId: string,
    imageId: string,
    variantId: string | null,
  ) {
    const row = await catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      const before = await this.find(productId, imageId, tx);
      await this.assertVariant(productId, variantId, tx);
      const after = await tx.productImage.update({
        where: { id: imageId },
        data: { variantId },
        select: FIELDS,
      });
      await this.record(
        'UPDATE',
        imageId,
        { variantId: before.variantId },
        { variantId },
        tx,
      );
      return after;
    });
    return { data: await this.shape(row) };
  }

  async remove(
    user: AuthUser,
    productId: string,
    imageId: string,
  ): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    const row = await catalogWrite(this.repository.prisma, async (tx) => {
      await this.products.accessible(user, productId, true, tx);
      const before = await this.find(productId, imageId, tx);
      await tx.productImage.update({
        where: { id: imageId },
        data: { deletedAt: new Date() },
      });
      await this.record('DELETE', imageId, audited(before), undefined, tx);
      return before;
    });
    await this.discard(tenantId, row.storageKey);
    await this.discard(tenantId, derivativeKey(row.storageKey));
  }

  /** Best effort: a left-over object is unreachable (no active row points to it). */
  private async discard(tenantId: string, key: string): Promise<void> {
    try {
      await this.storage.remove(tenantId, key);
    } catch {
      this.logger.warn(`Görsel nesnesi silinemedi, depoda sahipsiz: ${key}`);
    }
  }
}
