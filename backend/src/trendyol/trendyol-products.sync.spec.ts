import { describe, expect, it, vi } from 'vitest';
import {
  parseProductPage,
  type TrendyolProduct,
} from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  TrendyolProductsSync,
  isTrendyolProductActive,
  parseImportPayload,
  parsePullPayload,
  pickMatches,
  planNewProducts,
  productHash,
} from './trendyol-products.sync.js';

const item = (
  barcode: string,
  stockCode: string | null = null,
): TrendyolProduct => ({
  barcode,
  stockCode,
  title: 'T',
  productMainId: null,
  approved: true,
  lastUpdateDate: null,
  vatRate: null as number | null,
  quantity: null,
  salePrice: null,
  listPrice: null,
  images: [] as string[],
});

describe('parseProductPage', () => {
  it('flattens V2 approved variants and reads flat unapproved items', () => {
    const approved = parseProductPage({
      totalPages: 1,
      content: [
        {
          contentId: 7,
          title: 'Kılıf',
          productMainId: 'M1',
          images: [
            { url: 'https://cdn.dsmcdn.com/a.jpg' },
            { url: 'http://insecure/x.jpg' },
            { url: 'https://cdn.dsmcdn.com/a.jpg' },
            { nope: 1 },
          ],
          lastModifiedDate: 1700000000000,
          variants: [
            {
              barcode: 'B1',
              stockCode: 'S1',
              vatRate: 20,
              sellerModifiedDate: 1700000005000,
              stock: { quantity: 4, lastModifiedDate: 1700000001000 },
              price: { salePrice: 99.9, listPrice: 120 },
            },
            { stockCode: 'no-barcode' },
          ],
        },
      ],
    });
    expect(approved.items).toEqual([
      {
        barcode: 'B1',
        stockCode: 'S1',
        title: 'Kılıf',
        productMainId: 'M1',
        approved: true,
        lastUpdateDate: new Date(1700000005000),
        vatRate: 20,
        quantity: 4,
        salePrice: '99.90',
        listPrice: '120.00',
        images: ['https://cdn.dsmcdn.com/a.jpg'],
      },
    ]);
    const pending = parseProductPage(
      {
        totalPages: 1,
        content: [{ barcode: 'U1', quantity: 2, salePrice: 5 }],
      },
      'unapproved',
    );
    expect(pending.items[0]).toMatchObject({
      barcode: 'U1',
      approved: false,
      quantity: 2,
      salePrice: '5.00',
    });
    expect(
      parseProductPage({ totalElements: 0, totalPages: 0, content: null }),
    ).toEqual({ items: [], totalPages: 0 });
  });

  it('keeps only known fields and skips items without barcode', () => {
    const page = parseProductPage({
      totalPages: 3,
      content: [
        {
          barcode: ' 869 ',
          stockCode: 'SKU-1',
          lastUpdateDate: 1700000000000,
          secret: 'x',
        },
        { stockCode: 'no-barcode' },
        null,
      ],
    });
    expect(page.totalPages).toBe(3);
    expect(page.items).toEqual([
      {
        barcode: '869',
        stockCode: 'SKU-1',
        title: null,
        productMainId: null,
        approved: true,
        lastUpdateDate: new Date(1700000000000),
        vatRate: null,
        quantity: null,
        salePrice: null,
        listPrice: null,
        images: [],
      },
    ]);
  });

  it('reads flat item images, in order, capped at 8', () => {
    const urls = Array.from(
      { length: 12 },
      (_, i) => `https://cdn.dsmcdn.com/${i}.jpg`,
    );
    const page = parseProductPage({
      totalPages: 1,
      content: [{ barcode: 'F1', images: urls.map((url) => ({ url })) }],
    });
    expect(page.items[0]!.images).toEqual(urls.slice(0, 8));
  });

  it('parses archived and onSale flags when present on V2 content/variant or flat items', () => {
    const page = parseProductPage({
      totalPages: 1,
      content: [
        {
          title: 'Aktif Ürün',
          archived: false,
          onSale: true,
          variants: [{ barcode: 'A1', stockCode: 'SA1' }],
        },
        {
          title: 'Arşivli Ürün',
          archived: true,
          onSale: false,
          variants: [{ barcode: 'A2', stockCode: 'SA2' }],
        },
      ],
    });
    expect(page.items[0]).toMatchObject({
      barcode: 'A1',
      approved: true,
      archived: false,
      onSale: true,
    });
    expect(page.items[1]).toMatchObject({
      barcode: 'A2',
      approved: true,
      archived: true,
      onSale: false,
    });
    expect(isTrendyolProductActive(page.items[0]!)).toBe(true);
    expect(isTrendyolProductActive(page.items[1]!)).toBe(false);
  });

  it('rejects a body without content', () => {
    expect(() => parseProductPage({})).toThrow(SyncError);
    expect(() => parseProductPage(null)).toThrow(SyncError);
  });

  it('clamps bad totalPages to 0', () => {
    expect(parseProductPage({ content: [], totalPages: -1 }).totalPages).toBe(
      0,
    );
    expect(parseProductPage({ content: [], totalPages: 'x' }).totalPages).toBe(
      0,
    );
  });
});

describe('pickMatches', () => {
  const variants = [
    { id: 'v1', sku: 'ABC', barcode: '111' },
    { id: 'v2', sku: 'dup', barcode: null },
    { id: 'v3', sku: 'DUP', barcode: null },
    { id: 'v4', sku: 'only', barcode: null },
  ];

  it('prefers barcode, then unique SKU case-insensitively', () => {
    const m = pickMatches(
      [
        item('111', 'only'),
        item('222', 'ONLY'),
        item('333', 'dup'),
        item('444'),
      ],
      variants,
    );
    expect(m.get('111')).toBe('v1');
    expect(m.get('222')).toBe('v4');
    expect(m.has('333')).toBe(false); // ambiguous SKU never guessed
    expect(m.has('444')).toBe(false);
  });
});

describe('planNewProducts', () => {
  const t = (
    barcode: string,
    stockCode: string | null,
    main: string | null,
    vat: number | null = 20,
  ) => ({ ...item(barcode, stockCode), productMainId: main, vatRate: vat });

  it('groups by productMainId, falls back to barcode SKU, maps VAT', () => {
    const r = planNewProducts(
      [t('1', 'A-S', 'M1'), t('2', 'A-M', 'M1'), t('3', null, null, 18)],
      { skus: new Set(), barcodes: new Set() },
    );
    expect(r.skipped).toBe(0);
    expect(r.products).toEqual([
      {
        name: 'T',
        vatRate: '20',
        status: 'active',
        variants: [
          { sku: 'A-S', barcode: '1' },
          { sku: 'A-M', barcode: '2' },
        ],
        images: [],
      },
      {
        name: 'T',
        vatRate: null,
        status: 'active',
        variants: [{ sku: '3', barcode: '3' }],
        images: [],
      },
    ]);
  });

  it('sets status to draft for unapproved, archived, or not-on-sale items', () => {
    const r = planNewProducts(
      [
        { ...t('1', 'A', null), approved: false },
        { ...t('2', 'B', null), approved: true, archived: true },
        { ...t('3', 'C', null), approved: true, onSale: false },
        { ...t('4', 'D', null), approved: true, archived: false, onSale: true },
      ],
      { skus: new Set(), barcodes: new Set() },
    );
    expect(r.products.map((p) => [p.variants[0]!.sku, p.status])).toEqual([
      ['A', 'draft'],
      ['B', 'draft'],
      ['C', 'draft'],
      ['D', 'active'],
    ]);
  });

  it('merges group images without duplicates', () => {
    const r = planNewProducts(
      [
        { ...t('1', 'A', 'M1'), images: ['https://x/1', 'https://x/2'] },
        { ...t('2', 'B', 'M1'), images: ['https://x/2', 'https://x/3'] },
      ],
      { skus: new Set(), barcodes: new Set() },
    );
    expect(r.products[0]!.images).toEqual([
      'https://x/1',
      'https://x/2',
      'https://x/3',
    ]);
  });

  it('leaves out taken and repeated identifiers', () => {
    const r = planNewProducts(
      [
        t('1', 'X', null),
        t('2', 'taken', null),
        t('3', 'x', null),
        t('9', 'Y', null),
      ],
      { skus: new Set(['taken']), barcodes: new Set(['9']) },
    );
    expect(r.skipped).toBe(3);
    expect(r.products.map((p) => p.variants)).toEqual([
      [{ sku: 'X', barcode: '1' }],
    ]);
  });
});

describe('parseImportPayload', () => {
  it('needs exactly a uuid actor', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(parseImportPayload({ actorUserId: id })).toEqual({
      actorUserId: id,
    });
    expect(() => parseImportPayload({})).toThrow(SyncError);
    expect(() => parseImportPayload({ actorUserId: 'x' })).toThrow(SyncError);
    expect(() => parseImportPayload({ actorUserId: id, extra: 1 })).toThrow(
      SyncError,
    );
  });

  it('accepts an optional integer limit between 1 and 5000', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(parseImportPayload({ actorUserId: id, limit: 2 })).toEqual({
      actorUserId: id,
      limit: 2,
    });
    expect(parseImportPayload({ actorUserId: id, limit: 5000 }).limit).toBe(
      5000,
    );
    for (const bad of [0, -1, 1.5, '2', null, 5001, NaN]) {
      expect(() => parseImportPayload({ actorUserId: id, limit: bad })).toThrow(
        SyncError,
      );
    }
  });
});

describe('parsePullPayload / productHash', () => {
  it('accepts only an empty object', () => {
    expect(parsePullPayload({})).toEqual({});
    expect(() => parsePullPayload({ a: 1 })).toThrow(SyncError);
    expect(() => parsePullPayload([])).toThrow(SyncError);
  });

  it('hash is stable and content-sensitive', () => {
    expect(productHash(item('1'))).toBe(productHash(item('1')));
    expect(productHash(item('1'))).not.toBe(productHash(item('1', 'x')));
    expect(productHash(item('1'))).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('TrendyolProductsSync.run', () => {
  function setup(pages: TrendyolProduct[][], liveCallsAllowed = true) {
    const adapter = {
      listProducts: vi.fn(
        (_c: unknown, page: number, _s: number, source: string) =>
          Promise.resolve(
            source === 'approved'
              ? { items: pages[page] ?? [], totalPages: pages.length }
              : { items: [], totalPages: 0 },
          ),
      ),
    };
    const products = {
      matchVariantsForChannel: vi.fn(() =>
        Promise.resolve([{ id: 'v1', sku: 'A', barcode: '111' }]),
      ),
      takenIdentifiers: vi.fn(() =>
        Promise.resolve({
          skus: new Set<string>(),
          barcodes: new Set<string>(),
        }),
      ),
      createFromChannel: vi.fn(
        (_c: string, p: { variants: { barcode: string }[] }) =>
          Promise.resolve({
            id: 'p',
            variants: p.variants.map((v) => ({
              id: `new-${v.barcode}`,
              barcode: v.barcode,
            })),
          }),
      ),
      activateDraftsFromChannel: vi.fn(() => Promise.resolve(0)),
    };
    const images = {
      hasImages: vi.fn(() => Promise.resolve(false)),
      addFromChannel: vi.fn(() => Promise.resolve(true)),
    };
    const downloader = {
      download: vi.fn((url: string) =>
        url.includes('bad')
          ? Promise.reject(new Error('HOST_NOT_ALLOWED'))
          : Promise.resolve(Buffer.from('img')),
      ),
    };
    const linked: [string, string][] = [];
    const takeRate = vi.fn(() => Promise.resolve());
    const ctx = {
      tenantId: 't',
      companyId: 'c',
      channelAccountId: 'a',
      channel: 'trendyol',
      syncJobId: 'j',
      attempt: 1,
      credentials: {},
      liveCallsAllowed,
      stats: emptyStats(),
      takeRate,
      claim: vi.fn((i: { externalId: string }) =>
        Promise.resolve({
          decision: 'created' as const,
          refId: `ref-${i.externalId}`,
          localId: null,
          needsImport: true,
        }),
      ),
      linkLocal: vi.fn((r: string, l: string) => {
        linked.push([r, l]);
        return Promise.resolve();
      }),
    } as unknown as SyncContext;
    const svc = new TrendyolProductsSync(
      { registerKind: vi.fn() } as never,
      products as never,
      images as never,
      downloader as never,
      adapter as never,
    );
    return {
      svc,
      ctx,
      adapter,
      linked,
      takeRate,
      products,
      images,
      downloader,
    };
  }

  it('pages through, links matches, counts unmatched as skipped', async () => {
    const { svc, ctx, adapter, linked, takeRate } = setup([
      [item('111'), item('999')],
      [item('888')],
    ]);
    await svc.run(ctx);
    expect(adapter.listProducts).toHaveBeenCalledTimes(3);
    expect(takeRate).toHaveBeenCalledTimes(3);
    expect(linked).toEqual([['ref-111', 'v1']]);
    expect(ctx.stats.skipped).toBe(2);
  });

  it('import mode creates active products for approved unmatched items and links them', async () => {
    const { svc, ctx, linked, products } = setup([
      [item('111'), item('999', 'S9')],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111');
    expect(products.createFromChannel).toHaveBeenCalledTimes(1);
    expect(products.createFromChannel.mock.calls[0][1]).toEqual({
      name: 'T',
      vatRate: null,
      status: 'active',
      variants: [{ sku: 'S9', barcode: '999' }],
    });
    expect(linked).toEqual([
      ['ref-111', 'v1'],
      ['ref-999', 'new-999'],
    ]);
    expect(ctx.stats.skipped).toBe(0);
    expect(ctx.stats.updated).toBe(1);
  });

  it('promotes previously linked draft products to active on subsequent pull without touching archived/off-sale items', async () => {
    const { svc, ctx, products } = setup([
      [
        { ...item('111'), approved: true, archived: false, onSale: true },
        { ...item('222'), approved: true, archived: true, onSale: true },
        { ...item('333'), approved: true, archived: false, onSale: false },
      ],
    ]);
    vi.mocked(ctx.claim).mockImplementation((i) =>
      Promise.resolve({
        decision: 'unchanged' as const,
        refId: `ref-${i.externalId}`,
        localId: `linked-${i.externalId}`,
        needsImport: false,
      }),
    );
    await svc.run(ctx);
    expect(products.activateDraftsFromChannel).toHaveBeenCalledTimes(1);
    expect(products.activateDraftsFromChannel).toHaveBeenCalledWith(
      'c',
      ['linked-111'],
      null,
    );
  });

  it('import downloads images into the new product; failures only count', async () => {
    const { svc, ctx, images, downloader } = setup([
      [
        {
          ...item('999', 'S9'),
          images: ['https://cdn.dsmcdn.com/a.jpg', 'https://bad/b.jpg'],
        },
        item('998', 'S8'),
      ],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111');
    expect(downloader.download).toHaveBeenCalledTimes(2);
    expect(images.addFromChannel).toHaveBeenCalledTimes(1);
    expect(images.addFromChannel).toHaveBeenCalledWith(
      'c',
      'p',
      expect.any(Buffer),
      '11111111-1111-4111-8111-111111111111',
    );
    expect(ctx.stats.imagesAdded).toBe(1);
    expect(ctx.stats.imagesFailed).toBe(1);
    expect(ctx.stats.updated).toBe(2);
  });

  it('import does not count a file the product already has as added', async () => {
    const { svc, ctx, images } = setup([
      [
        {
          ...item('999', 'S9'),
          images: [
            'https://cdn.dsmcdn.com/a.jpg',
            'https://cdn.dsmcdn.com/b.jpg',
          ],
        },
      ],
    ]);
    images.addFromChannel
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111');
    expect(images.addFromChannel).toHaveBeenCalledTimes(2);
    expect(ctx.stats.imagesAdded).toBe(1);
    expect(ctx.stats.imagesFailed ?? 0).toBe(0);
  });

  it('import does not add images to a product that already has some', async () => {
    const { svc, ctx, images, downloader } = setup([
      [{ ...item('999', 'S9'), images: ['https://cdn.dsmcdn.com/a.jpg'] }],
    ]);
    images.hasImages.mockResolvedValue(true);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111');
    expect(downloader.download).not.toHaveBeenCalled();
    expect(images.addFromChannel).not.toHaveBeenCalled();
  });

  it('import re-run: matched (existing) products get no images', async () => {
    const { svc, ctx, images, downloader } = setup([
      [{ ...item('111'), images: ['https://cdn.dsmcdn.com/a.jpg'] }],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111');
    expect(downloader.download).not.toHaveBeenCalled();
    expect(images.addFromChannel).not.toHaveBeenCalled();
  });

  it('import limit creates at most N products and skips the rest', async () => {
    const { svc, ctx, products } = setup([
      [item('901'), item('902'), item('903'), item('904'), item('905')],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111', 2);
    expect(products.createFromChannel).toHaveBeenCalledTimes(2);
    expect(ctx.stats.updated).toBe(2);
    expect(ctx.stats.skipped).toBe(3);
  });

  it('import limit stops fetching pages once it is reached', async () => {
    const { svc, ctx, adapter, products } = setup([
      [item('901'), item('902')],
      [item('903')],
      [item('904')],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111', 2);
    expect(adapter.listProducts).toHaveBeenCalledTimes(1);
    expect(products.createFromChannel).toHaveBeenCalledTimes(2);
  });

  it('import limit spans pages', async () => {
    const { svc, ctx, products } = setup([
      [item('901')],
      [item('902')],
      [item('903')],
    ]);
    await svc.run(ctx, '11111111-1111-4111-8111-111111111111', 2);
    expect(products.createFromChannel).toHaveBeenCalledTimes(2);
  });

  it('refuses to call Trendyol when live calls are off', async () => {
    const { svc, ctx, adapter } = setup([[item('111')]], false);
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'SYNC_LIVE_CALLS_DISABLED',
    });
    expect(adapter.listProducts).not.toHaveBeenCalled();
  });
});
