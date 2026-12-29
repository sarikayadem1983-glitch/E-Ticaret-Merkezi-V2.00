import type {
  CustomerAddress,
  CustomerPii,
} from '../customers/customer-pii.js';
import { Logger } from '@nestjs/common';
import type { ChannelAdapter, ConnectionResult } from './channel-adapter.js';
import { channelDefinition } from './channel-adapter.js';
import { SyncError, httpFailure } from '../sync/sync-errors.js';
import type { OrderStatus } from '../orders/order-status.js';
import {
  isTrendyolCarrierCode,
  type TrendyolCarrierCode,
} from './trendyol-carriers.js';

const DEFAULT_BASE = 'https://apigw.trendyol.com';
const TIMEOUT_MS = 10_000;

/**
 * Trendyol adapter (INT-03: connection test only; product/stock/order calls
 * come with INT-TY-01…03). Read-only: lists one product. Credentials are used
 * for the request header only and never logged or returned; response bodies
 * are not read.
 */
import type {
  ChannelAttributeInput,
  ChannelCategoryInput,
} from './channel-adapter.js';

export class TrendyolAdapter implements ChannelAdapter {
  readonly definition = channelDefinition('trendyol')!;

  constructor(
    private readonly baseUrl: string = DEFAULT_BASE,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async testConnection(
    credentials: Readonly<Record<string, string>>,
  ): Promise<ConnectionResult> {
    const { supplierId, apiKey, apiSecret } = credentials;
    if (
      !supplierId ||
      !apiKey ||
      !apiSecret ||
      !/^\d{1,20}$/.test(supplierId)
    ) {
      return { ok: false, code: 'INVALID_CREDENTIALS' };
    }
    const url = `${this.baseUrl}/integration/product/sellers/${supplierId}/products/approved?page=0&size=1`;
    let status: number;
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
          'User-Agent': `${supplierId} - SelfIntegration`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      await res.body?.cancel();
    } catch {
      return { ok: false, code: 'UNAVAILABLE' };
    }
    if (status >= 200 && status < 300) return { ok: true };
    if (status === 401) return { ok: false, code: 'INVALID_CREDENTIALS' };
    if (status === 403) return { ok: false, code: 'FORBIDDEN' };
    if (status === 429 || status >= 500)
      return { ok: false, code: 'UNAVAILABLE' };
    return { ok: false, code: 'UNKNOWN' };
  }

  /**
   * INT-TY-01a: one page of the seller's products (read-only). Only the fields
   * needed for matching are kept; anything else in the response is dropped.
   * Non-2xx → SyncError via httpFailure; credentials never appear in errors.
   */
  async listProducts(
    credentials: Readonly<Record<string, string>>,
    page: number,
    size: number,
    source: TrendyolProductSource = 'approved',
  ): Promise<TrendyolProductPage> {
    // R-32: V2 filterProducts (V1 product services sunset 2026-10-15).
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/product/sellers/${id}/products/${source}?page=${page}&size=${Math.min(size, PRODUCT_PAGE_MAX)}`,
    );
    return parseProductPage(body, source);
  }

  /** INT-TY-02b: the seller's product with this barcode (read-only), or null. */
  async findByBarcode(
    credentials: Readonly<Record<string, string>>,
    barcode: string,
    /** Called before every request (approved, then unapproved) so each one is rate-limited. */
    takeRate: () => Promise<void> = () => Promise.resolve(),
  ): Promise<TrendyolProduct | null> {
    for (const source of PRODUCT_SOURCES) {
      await takeRate();
      const page = await this.getJson(
        credentials,
        (id) =>
          `/integration/product/sellers/${id}/products/${source}?page=0&size=1&barcode=${encodeURIComponent(barcode)}`,
      );
      const item = parseProductPage(page, source).items.find(
        (i) => i.barcode === barcode,
      );
      if (item) return item;
    }
    return null;
  }

  /**
   * INT-TY-02b: WRITES stock and price to Trendyol (updatePriceAndInventory,
   * at most 1000 items). Returns Trendyol's batch request id; the outcome per
   * item comes from getBatchResult. Values are absolute, so a retry is safe.
   */
  async updatePriceAndInventory(
    credentials: Readonly<Record<string, string>>,
    items: readonly TrendyolStockPriceItem[],
  ): Promise<string> {
    if (items.length === 0 || items.length > 1000) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.request(
      credentials,
      (id) =>
        `/integration/inventory/sellers/${id}/products/price-and-inventory`,
      'POST',
      { items },
    );
    const batchId = str(
      (body as { batchRequestId?: unknown })?.batchRequestId,
      100,
    );
    if (!batchId || !/^[A-Za-z0-9-]{1,100}$/.test(batchId)) {
      throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
    }
    return batchId;
  }

  /** INT-TY-02b: per-item outcome of a batch request (read-only). */
  async getBatchResult(
    credentials: Readonly<Record<string, string>>,
    batchRequestId: string,
  ): Promise<TrendyolBatchResult> {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(batchRequestId)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/product/sellers/${id}/products/batch-requests/${batchRequestId}`,
    );
    return parseBatchResult(body);
  }

  /**
   * INT-TY-03: one page of shipment packages modified in [start, end] (read-only,
   * getShipmentPackages; Trendyol allows at most 2 weeks per query).
   */
  async listShipmentPackages(
    credentials: Readonly<Record<string, string>>,
    start: Date,
    end: Date,
    page: number,
    size: number,
  ): Promise<TrendyolPackagePage> {
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/order/sellers/${id}/orders?startDate=${start.getTime()}&endDate=${end.getTime()}&page=${page}&size=${size}&orderByField=PackageLastModifiedDate&orderByDirection=ASC`,
    );
    return parsePackagePage(body);
  }

  /**
   * INT-TY-03b: return claims CREATED in [start, end] (Trendyol filters on the
   * claim creation date, confirmed by the user 2026-11-29), read-only (getClaims).
   * The range must not exceed 14 days; the claims sync walks windows. Approving or rejecting claim items is a live write and is not done here.
   */
  async listClaims(
    credentials: Readonly<Record<string, string>>,
    start: Date,
    end: Date,
    page: number,
    size: number,
  ): Promise<TrendyolClaimPage> {
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/order/sellers/${id}/claims?startDate=${start.getTime()}&endDate=${end.getTime()}&page=${page}&size=${size}`,
    );
    return parseClaimPage(body);
  }

  /**
   * Customer questions in [start, end], least recently modified first. The docs do
   * not say whether the range applies to the creation or the modification date
   * (read-only, getQuestions/filter;
   * Trendyol allows at most 2 weeks per query and page size <= 50). Answering
   * questions is a live write handled by `answerQuestion`.
   */
  async listQuestions(
    credentials: Readonly<Record<string, string>>,
    start: Date,
    end: Date,
    page: number,
    size: number,
  ): Promise<TrendyolQuestionPage> {
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/qna/sellers/${id}/questions/filter?startDate=${start.getTime()}&endDate=${end.getTime()}&page=${page}&size=${Math.min(size, QUESTION_PAGE_MAX)}&orderByField=LastModifiedDate&orderByDirection=ASC`,
    );
    return parseQuestionPage(body);
  }

  /**
   * WRITES an answer to a WAITING_FOR_ANSWER customer question on Trendyol
   * (createAnswer, 10–2000 chars). The 2xx response body is cancelled without
   * reading because Trendyol docs disagree on its format.
   */
  async answerQuestion(
    credentials: Readonly<Record<string, string>>,
    questionId: string,
    text: string,
  ): Promise<void> {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (
      typeof questionId !== 'string' ||
      !QUESTION_ID.test(questionId) ||
      trimmed.length < ANSWER_MIN ||
      trimmed.length > ANSWER_MAX
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.request(
      credentials,
      (id) =>
        `/integration/qna/sellers/${id}/questions/${questionId}/answers`,
      'POST',
      { text: trimmed },
      true,
    );
  }

  /**
   * Buybox status for 1–10 barcodes (POST, read-only towards Trendyol).
   * Price updates are never performed here.
   */
  async listBuybox(
    credentials: Readonly<Record<string, string>>,
    barcodes: readonly string[],
  ): Promise<TrendyolBuyboxResult> {
    if (
      barcodes.length === 0 ||
      barcodes.length > BUYBOX_BATCH_MAX ||
      barcodes.some(
        (b) => typeof b !== 'string' || b.trim() === '' || b.length > 100,
      ) ||
      new Set(barcodes).size !== barcodes.length
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.request(
      credentials,
      (id) => `/integration/product/sellers/${id}/products/buybox-information`,
      'POST',
      { barcodes: [...barcodes] },
    );
    return parseBuyboxInfo(body, barcodes);
  }

  /**
   * SHP-02: the common (Trendyol-contracted cargo) label of a package, read-only
   * (getCommonLabel). The label must already exist on Trendyol: creating one
   * (createCommonLabel) is a live write and is not done here.
   */
  async getCommonLabel(
    credentials: Readonly<Record<string, string>>,
    trackingNo: string,
  ): Promise<TrendyolLabel> {
    if (!TRACKING_NO.test(trackingNo)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.getJson(
      credentials,
      (id) => `/integration/sellers/${id}/common-label/${trackingNo}`,
    );
    return parseLabel(body);
  }

  /**
   * INT-TY-03c: WRITES a package status to Trendyol (updatePackage): `Picking`,
   * or `Invoiced` with the invoice number. Trendyol sets every other status
   * itself. The response body is not read.
   */
  async updatePackageStatus(
    credentials: Readonly<Record<string, string>>,
    packageId: string,
    update: TrendyolPackageStatusUpdate,
  ): Promise<void> {
    if (!PACKAGE_ID.test(packageId) || !validLines(update.lines)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (
      update.status === 'Invoiced'
        ? !update.invoiceNumber || !INVOICE_NO.test(update.invoiceNumber)
        : update.status !== 'Picking' || update.invoiceNumber !== undefined
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.request(
      credentials,
      (id) => `/integration/order/sellers/${id}/shipment-packages/${packageId}`,
      'PUT',
      {
        lines: update.lines,
        params:
          update.status === 'Invoiced'
            ? { invoiceNumber: update.invoiceNumber }
            : {},
        status: update.status,
      },
    );
  }

  /**
   * INT-TY-03c: WRITES "cannot supply" for the given lines (unsupplied). Trendyol
   * cancels them; a partly cancelled package is split under a new package id,
   * so callers send every line of the package (whole-package cancel only).
   */
  async markUnsupplied(
    credentials: Readonly<Record<string, string>>,
    packageId: string,
    lines: readonly TrendyolPackageLineQty[],
    reasonId: UnsuppliedReason,
  ): Promise<void> {
    if (
      !PACKAGE_ID.test(packageId) ||
      !validLines(lines) ||
      !UNSUPPLIED_REASONS.includes(reasonId)
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.request(
      credentials,
      (id) =>
        `/integration/order/sellers/${id}/shipment-packages/${packageId}/items/unsupplied`,
      'PUT',
      { lines, reasonId, shouldKeepPreviousStatus: false },
    );
  }

  /**
   * WRITES a cargo provider change for a shipment package to Trendyol
   * (changeCargoProvider). Validated locally; the response body is not read.
   */
  async changeCargoProvider(
    credentials: Readonly<Record<string, string>>,
    packageId: string,
    code: TrendyolCarrierCode,
  ): Promise<void> {
    if (!PACKAGE_ID.test(packageId) || !isTrendyolCarrierCode(code)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.request(
      credentials,
      (id) =>
        `/integration/order/sellers/${id}/shipment-packages/${packageId}/cargo-providers`,
      'PUT',
      { cargoProvider: code },
    );
  }

  /**
   * INT-TY-03c-2: WRITES approval of return claim items (approveClaimLineItems).
   * Trendyol accepts only items in WaitingInAction. The response body is not read.
   */
  async approveClaimItems(
    credentials: Readonly<Record<string, string>>,
    claimId: string,
    claimItemIds: readonly string[],
  ): Promise<void> {
    if (!CLAIM_REF.test(claimId) || !validClaimItems(claimItemIds)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.request(
      credentials,
      (id) =>
        `/integration/order/sellers/${id}/claims/${claimId}/items/approve`,
      'PUT',
      { claimLineItemIdList: claimItemIds, params: {} },
    );
  }

  /**
   * INT-TY-03c-2: WRITES a rejection request for return claim items
   * (createClaimIssue, multipart). 451 and 1651 go without attachments; the
   * other supported reasons need 1–3 files (form field `files`). The
   * response body is not read.
   */
  async rejectClaimItems(
    credentials: Readonly<Record<string, string>>,
    claimId: string,
    claimItemIds: readonly string[],
    reasonId: ClaimRejectReason,
    description: string,
    files: readonly ClaimFile[] = [],
  ): Promise<void> {
    const text = description.trim();
    const bytes = files.reduce((n, f) => n + f.data.length, 0);
    if (
      !CLAIM_REF.test(claimId) ||
      !validClaimItems(claimItemIds) ||
      !CLAIM_REJECT_REASONS.includes(reasonId) ||
      text.length === 0 ||
      text.length > 500 ||
      (needsClaimFile(reasonId)
        ? files.length === 0 || files.length > MAX_CLAIM_FILES
        : files.length > 0) ||
      bytes > MAX_CLAIM_FILES_BYTES ||
      files.some((f) => f.data.length === 0 || !CLAIM_FILE_NAME.test(f.name))
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const form = new FormData();
    form.set('claimIssueReasonId', String(reasonId));
    form.set('claimItemIdList', claimItemIds.join(','));
    form.set('description', text);
    for (const f of files) {
      form.append(
        'files',
        new Blob([new Uint8Array(f.data)], { type: f.contentType }),
        f.name,
      );
    }
    await this.request(
      credentials,
      (id) => `/integration/order/sellers/${id}/claims/${claimId}/issue`,
      'POST',
      form,
    );
  }

  /**
   * INT-TY-01b: the approved product content holding this barcode (read-only,
   * V2 filterProducts approved), or null. Only the fields a content update needs.
   */
  async findApprovedContent(
    credentials: Readonly<Record<string, string>>,
    barcode: string,
  ): Promise<TrendyolApprovedContent | null> {
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/product/sellers/${id}/products/approved?barcode=${encodeURIComponent(barcode)}&size=1`,
    );
    return parseApprovedContent(body, barcode);
  }

  /**
   * INT-TY-01b: WRITES title/description of approved products (V2
   * content-bulk-update, partial: omitted fields stay unchanged). Returns the
   * batch request id; the outcome comes from getContentBatchStatus.
   */
  async updateApprovedContent(
    credentials: Readonly<Record<string, string>>,
    items: readonly TrendyolContentUpdate[],
  ): Promise<string> {
    if (
      items.length === 0 ||
      items.length > 1000 ||
      !items.every(
        (i) =>
          CONTENT_ID.test(i.contentId) &&
          (i.title === undefined ||
            (i.title.trim() !== '' && i.title.length <= MAX_TITLE)) &&
          (i.description === undefined ||
            i.description.length <= MAX_DESCRIPTION) &&
          (i.title !== undefined || i.description !== undefined),
      )
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.request(
      credentials,
      (id) => `/integration/product/sellers/${id}/products/content-bulk-update`,
      'POST',
      {
        items: items.map((i) => ({
          contentId: Number(i.contentId),
          ...(i.title !== undefined ? { title: i.title } : {}),
          ...(i.description !== undefined
            ? { description: i.description }
            : {}),
        })),
      },
    );
    const batchId = str(
      (body as { batchRequestId?: unknown })?.batchRequestId,
      100,
    );
    if (!batchId || !/^[A-Za-z0-9-]{1,100}$/.test(batchId)) {
      throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
    }
    return batchId;
  }

  /** INT-TY-01b: overall outcome of a content batch (read-only). */
  async getContentBatchStatus(
    credentials: Readonly<Record<string, string>>,
    batchRequestId: string,
  ): Promise<TrendyolContentBatchStatus> {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(batchRequestId)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.getJson(
      credentials,
      (id) =>
        `/integration/product/sellers/${id}/products/batch-requests/${batchRequestId}`,
    );
    return parseContentBatchStatus(body);
  }

  /** INT-TY-01b-2: the whole category tree, flattened (read-only). */
  async getCategoryTree(
    credentials: Readonly<Record<string, string>>,
  ): Promise<ChannelCategoryInput[]> {
    return parseCategoryTree(
      await this.getJson(
        credentials,
        () => '/integration/product/product-categories',
      ),
    );
  }

  /** INT-TY-01b-2: attributes of one category, without their values (read-only). */
  async getCategoryAttributes(
    credentials: Readonly<Record<string, string>>,
    categoryId: string,
  ): Promise<ChannelAttributeInput[]> {
    assertNumericId(categoryId);
    return parseCategoryAttributes(
      await this.getJson(
        credentials,
        () => `/integration/product/categories/${categoryId}/attributes`,
      ),
    );
  }

  /** INT-TY-01b-2: listed values of one attribute, at most VALUE_PAGES pages. */
  async getAttributeValues(
    credentials: Readonly<Record<string, string>>,
    categoryId: string,
    attributeId: string,
  ): Promise<{ externalId: string; name: string }[]> {
    assertNumericId(categoryId);
    assertNumericId(attributeId);
    const values = new Map<string, string>();
    for (let page = 0; page < VALUE_PAGES; page += 1) {
      const body = (await this.getJson(
        credentials,
        () =>
          `/integration/product/categories/${categoryId}/attributes/${attributeId}/values?page=${page}&size=1000`,
      )) as { totalPages?: unknown; content?: unknown } | null;
      if (body === null) break;
      if (!Array.isArray(body.content)) throw badShape();
      for (const v of body.content as Record<string, unknown>[]) {
        const id = numericId(v?.attributeValueId);
        const name = label(v?.attributeValueName);
        if (id && name) values.set(id, name);
      }
      if (page + 1 >= Number(body.totalPages ?? 1)) break;
    }
    return [...values].map(([externalId, name]) => ({ externalId, name }));
  }

  /** INT-TY-01b-2: brand id by exact name (the search is case sensitive). */
  async findBrand(
    credentials: Readonly<Record<string, string>>,
    name: string,
  ): Promise<number | null> {
    const body = await this.getJson(
      credentials,
      () =>
        `/integration/product/brands/by-name?name=${encodeURIComponent(name)}`,
    );
    if (body === null) return null;
    if (!Array.isArray(body)) throw badShape();
    const hit = (body as Record<string, unknown>[]).find(
      (b) => b?.name === name,
    );
    return numericId(hit?.id) ? Number(hit?.id) : null;
  }

  /** INT-TY-01b-2: WRITES new products; the result is a batch to be polled. */
  async createProducts(
    credentials: Readonly<Record<string, string>>,
    items: readonly object[],
  ): Promise<string> {
    const body = (await this.request(
      credentials,
      (id) => `/integration/product/sellers/${id}/v2/products`,
      'POST',
      { items },
    )) as { batchRequestId?: unknown } | null;
    const batchId = body?.batchRequestId;
    if (typeof batchId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(batchId)) {
      throw badShape();
    }
    return batchId;
  }

  private getJson(
    credentials: Readonly<Record<string, string>>,
    path: (supplierId: string) => string,
  ): Promise<unknown> {
    return this.request(credentials, path, 'GET');
  }

  private async request(
    credentials: Readonly<Record<string, string>>,
    path: (supplierId: string) => string,
    method: 'GET' | 'POST' | 'PUT',
    payload?: unknown,
    ignoreResponseBody = false,
  ): Promise<unknown> {
    const { supplierId, apiKey, apiSecret } = credentials;
    if (
      !supplierId ||
      !apiKey ||
      !apiSecret ||
      !/^\d{1,20}$/.test(supplierId)
    ) {
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
    }
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path(supplierId)}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
          'User-Agent': `${supplierId} - SelfIntegration`,
          Accept: 'application/json',
          // FormData sets its own multipart boundary header.
          ...(payload !== undefined && !(payload instanceof FormData)
            ? { 'Content-Type': 'application/json' }
            : {}),
        },
        body:
          payload instanceof FormData
            ? payload
            : payload !== undefined
              ? JSON.stringify(payload)
              : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new SyncError('CHANNEL_TIMEOUT', 'transient');
    }
    if (res.status < 200 || res.status >= 300) {
      await res.body?.cancel();
      throw httpFailure(res.status, res.headers.get('retry-after'));
    }
    if (ignoreResponseBody || method === 'PUT' || payload instanceof FormData) {
      // Order/claim/Q&A writes: success is the 2xx status; the body is not read.
      await res.body?.cancel();
      return null;
    }
    const text = await res.text().catch(() => null);
    // An empty 2xx body (Trendyol sends one for some empty lists) reads as null.
    if (text !== null && text.trim() === '') return null;
    try {
      return JSON.parse(text ?? '');
    } catch {
      // Shape only: never the body (it may hold customer data).
      log.warn(
        `Trendyol ${method} ${res.status}: non-JSON body (${res.headers.get('content-type') ?? '-'}, ${text?.length ?? 0} chars)`,
      );
      throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
    }
  }
}

const log = new Logger('TrendyolAdapter');

const VALUE_PAGES = 5;
const badShape = () => new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
const numericId = (v: unknown): string | null =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? String(v) : null;
/** Names are stored in VarChar(200). */
const label = (v: unknown): string =>
  typeof v === 'string' ? Array.from(v.trim()).slice(0, 200).join('') : '';
function assertNumericId(id: string): void {
  if (!/^\d{1,12}$/.test(id)) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
}

export function parseCategoryTree(body: unknown): ChannelCategoryInput[] {
  if (!Array.isArray(body)) throw badShape();
  const out = new Map<string, ChannelCategoryInput>();
  const stack = (body as unknown[]).map((node) => ({
    node,
    parent: null as string | null,
  }));
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    const raw = node as Record<string, unknown> | null;
    const id = numericId(raw?.id);
    const name = label(raw?.name);
    if (!id || !name || out.has(id)) continue;
    const children = Array.isArray(raw?.subCategories)
      ? (raw.subCategories as unknown[])
      : [];
    out.set(id, {
      externalId: id,
      parentExternalId: parent,
      name,
      isLeaf: children.length === 0,
    });
    for (const child of children) stack.push({ node: child, parent: id });
  }
  return [...out.values()];
}

export function parseCategoryAttributes(
  body: unknown,
): ChannelAttributeInput[] {
  const list = (body as { categoryAttributes?: unknown } | null)
    ?.categoryAttributes;
  if (!Array.isArray(list)) throw badShape();
  const out = new Map<string, ChannelAttributeInput>();
  for (const raw of list as Record<string, unknown>[]) {
    const attribute = raw?.attribute as Record<string, unknown> | undefined;
    const id = numericId(attribute?.id);
    const name = label(attribute?.name);
    if (!id || !name) continue;
    out.set(id, {
      externalId: id,
      name,
      required: raw.required === true,
      variesByVariant: raw.varianter === true,
      allowCustom: raw.allowCustom === true,
      values: [],
    });
  }
  return [...out.values()];
}

/** Top-level keys of a response (no values), for logs. */
const shape = (body: unknown): string =>
  body && typeof body === 'object'
    ? Array.isArray(body)
      ? `array(${body.length})`
      : Object.keys(body).slice(0, 12).join(',')
    : String(body === null ? 'null' : typeof body);

/** Trendyol shipment package id (numeric). */
export const PACKAGE_ID = /^\d{1,15}$/;
/** e-Fatura / e-Arşiv number: 3-character prefix, year, 9-digit sequence. */
export const INVOICE_NO = /^[A-Z0-9]{3}20\d{2}\d{9}$/;
/** Trendyol unsupplied reasons (500 stock out … 506 force majeure). */
export const UNSUPPLIED_REASONS = [500, 501, 502, 503, 504, 505, 506] as const;
export type UnsuppliedReason = (typeof UNSUPPLIED_REASONS)[number];

/** Trendyol claim / claim item id (numeric or UUID). */
export const CLAIM_REF = /^[A-Za-z0-9-]{1,40}$/;
/** Reject reasons that need no attachment: 451 sent for analysis, 1651 return package not delivered. */
export const CLAIM_REASONS_NO_FILE = [451, 1651] as const;
/**
 * Reject reasons that need at least one attachment (Trendyol claim-issue-reasons):
 * 51 misused/damaged, 151 missing part, 201 wrong product, 401 missing quantity,
 * 2051 protective packaging opened, 2079 sent correct, returned missing/damaged/different.
 */
export const CLAIM_REASONS_WITH_FILE = [51, 151, 201, 401, 2051, 2079] as const;
export const CLAIM_REJECT_REASONS = [
  ...CLAIM_REASONS_NO_FILE,
  ...CLAIM_REASONS_WITH_FILE,
] as const;
export type ClaimRejectReason = (typeof CLAIM_REJECT_REASONS)[number];
export const needsClaimFile = (r: ClaimRejectReason): boolean =>
  (CLAIM_REASONS_WITH_FILE as readonly number[]).includes(r);

/** Attachment of a claim rejection; type already checked by its first bytes. */
export interface ClaimFile {
  name: string;
  contentType: 'image/jpeg' | 'image/png' | 'application/pdf';
  data: Buffer;
}
/** At most 3 attachments, 5 MB together (Trendyol: 5 MB per file). */
export const MAX_CLAIM_FILES = 3;
export const MAX_CLAIM_FILES_BYTES = 5 * 1024 * 1024;
const CLAIM_FILE_NAME = /^[\w. -]{1,100}$/;
/** Claim items per approve/reject request. */
export const MAX_CLAIM_ITEMS = 50;

const validClaimItems = (ids: readonly string[]): boolean =>
  ids.length > 0 &&
  ids.length <= MAX_CLAIM_ITEMS &&
  ids.every((i) => CLAIM_REF.test(i)) &&
  new Set(ids).size === ids.length;

export interface TrendyolPackageLineQty {
  /** Trendyol order line id (number; ids stay below 2^53). */
  lineId: number;
  quantity: number;
}

export type TrendyolPackageStatusUpdate =
  | {
      status: 'Picking';
      lines: TrendyolPackageLineQty[];
      invoiceNumber?: undefined;
    }
  | {
      status: 'Invoiced';
      lines: TrendyolPackageLineQty[];
      invoiceNumber: string;
    };

const validLines = (lines: readonly TrendyolPackageLineQty[]): boolean =>
  lines.length > 0 &&
  lines.length <= 500 &&
  lines.every(
    (l) =>
      Number.isSafeInteger(l.lineId) &&
      l.lineId > 0 &&
      Number.isInteger(l.quantity) &&
      l.quantity > 0 &&
      l.quantity <= 10_000,
  ) &&
  new Set(lines.map((l) => l.lineId)).size === lines.length;

/** Trendyol product content id (numeric). */
export const CONTENT_ID = /^\d{1,15}$/;
/** Trendyol limits: title 100, description 30000 characters. */
export const MAX_TITLE = 100;
export const MAX_DESCRIPTION = 30_000;

export interface TrendyolApprovedContent {
  contentId: string;
  title: string | null;
  description: string | null;
}

export interface TrendyolContentUpdate {
  contentId: string;
  title?: string;
  description?: string;
}

export interface TrendyolContentBatchStatus {
  completed: boolean;
  succeeded: number;
  failed: number;
}

/** Exported for tests. The content whose variants include the barcode, or null. */
export function parseApprovedContent(
  body: unknown,
  barcode: string,
): TrendyolApprovedContent | null {
  const b = body as { content?: unknown } | null;
  if (!b || !Array.isArray(b.content)) {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  for (const raw of b.content as (Record<string, unknown> | null)[]) {
    if (!raw || typeof raw !== 'object') continue;
    const variants = Array.isArray(raw.variants)
      ? (raw.variants as (Record<string, unknown> | null)[])
      : [];
    if (!variants.some((v) => v && v.barcode === barcode)) continue;
    const contentId = idStr(raw.contentId);
    if (!contentId || !CONTENT_ID.test(contentId)) continue;
    return {
      contentId,
      title: typeof raw.title === 'string' ? raw.title : null,
      description: typeof raw.description === 'string' ? raw.description : null,
    };
  }
  return null;
}

/** Exported for tests. Item texts (failure reasons) are dropped. */
export function parseContentBatchStatus(
  body: unknown,
): TrendyolContentBatchStatus {
  const b = body as { status?: unknown; items?: unknown } | null;
  if (!b || typeof b !== 'object') {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items = Array.isArray(b.items)
    ? (b.items as (Record<string, unknown> | null)[])
    : [];
  const st = (v: unknown) => (typeof v === 'string' ? v.toUpperCase() : '');
  const succeeded = items.filter((i) => i && st(i.status) === 'SUCCESS').length;
  const failed = items.filter((i) => i && st(i.status) === 'FAILED').length;
  return {
    completed:
      st(b.status) === 'COMPLETED' ||
      (items.length > 0 && succeeded + failed === items.length),
    succeeded,
    failed,
  };
}

export interface TrendyolStockPriceItem {
  barcode: string;
  quantity: number;
  /** VAT-inclusive, 2 decimals. */
  salePrice: number;
  /** Must not be lower than salePrice. */
  listPrice: number;
}

export type BatchItemStatus = 'SUCCESS' | 'FAILED' | 'PENDING';

export interface TrendyolBatchResult {
  /** True when Trendyol finished processing every item. */
  completed: boolean;
  /** Per barcode; failure reasons are marketplace text and are dropped. */
  items: { barcode: string; status: BatchItemStatus }[];
}

/** Exported for tests. */
export function parseBatchResult(body: unknown): TrendyolBatchResult {
  const b = body as { status?: unknown; items?: unknown } | null;
  if (!b || typeof b !== 'object') {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items: TrendyolBatchResult['items'] = [];
  for (const raw of Array.isArray(b.items)
    ? (b.items as (Record<string, unknown> | null)[])
    : []) {
    if (!raw || typeof raw !== 'object') continue;
    const req = raw.requestItem as Record<string, unknown> | undefined;
    const barcode = str(req?.barcode ?? raw.barcode, 50);
    if (!barcode) continue;
    const st = typeof raw.status === 'string' ? raw.status.toUpperCase() : '';
    items.push({
      barcode,
      status:
        st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING',
    });
  }
  const status = typeof b.status === 'string' ? b.status.toUpperCase() : '';
  return {
    // An empty item list is never "done": the caller also checks that every
    // sent barcode came back.
    completed:
      items.length > 0 &&
      (status === 'COMPLETED' || items.every((i) => i.status !== 'PENDING')),
    items,
  };
}

export interface TrendyolProduct {
  barcode: string;
  stockCode: string | null;
  title: string | null;
  productMainId: string | null;
  approved: boolean | null;
  /** Whether archived on Trendyol (omitted when absent in the response). */
  archived?: boolean;
  /** Whether on sale on Trendyol (omitted when absent in the response). */
  onSale?: boolean;
  lastUpdateDate: Date | null;
  /** KDV percent as given by Trendyol (e.g. 20); null when absent. */
  vatRate: number | null;
  /** Stock on Trendyol (non-negative integer); null when absent/invalid. */
  quantity: number | null;
  /** VAT-inclusive sale price as a 2-digit decimal string ("199.90"); null when absent/invalid. */
  salePrice: string | null;
  /** VAT-inclusive list (strike-through) price, same format; null when absent/invalid. */
  listPrice: string | null;
  /**
   * Image URLs (https only, at most PRODUCT_IMAGES_MAX, in Trendyol order; the
   * first is the cover). Read from `images: [{ url }]` of the content (V2) or
   * of the flat item.
   */
  images: string[];
}

export const PRODUCT_IMAGES_MAX = 8;

/** `[{ url }]` (or plain strings) → unique https URLs, capped. Never throws. */
export function imageUrls(...sources: unknown[]): string[] {
  const out: string[] = [];
  for (const src of sources) {
    if (!Array.isArray(src)) continue;
    for (const entry of src) {
      const raw =
        typeof entry === 'string'
          ? entry
          : entry && typeof entry === 'object'
            ? (entry as { url?: unknown }).url
            : undefined;
      if (typeof raw !== 'string') continue;
      const url = raw.trim();
      if (url.length === 0 || url.length > 2048 || !/^https:\/\//i.test(url)) {
        continue;
      }
      if (!out.includes(url)) out.push(url);
      if (out.length >= PRODUCT_IMAGES_MAX) return out;
    }
  }
  return out;
}

/** Number → "123.45" (≥ 0, ≤ NUMERIC(12,2)); anything else null. */
export function priceString(v: unknown): string | null {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    v < 0 ||
    v > 9_999_999_999.99
  ) {
    return null;
  }
  return (Math.round(v * 100) / 100).toFixed(2);
}

/** V2 product lists: approved (content + variants) and unapproved (flat). */
export type TrendyolProductSource = 'approved' | 'unapproved';
export const PRODUCT_SOURCES: readonly TrendyolProductSource[] = [
  'approved',
  'unapproved',
];
/** V2 approved filter: size ≤ 100 and page × size ≤ 10000. */
export const PRODUCT_PAGE_MAX = 100;
export const PRODUCT_MAX_PAGES = 100;

export interface TrendyolProductPage {
  items: TrendyolProduct[];
  totalPages: number;
}

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.replaceAll('\0', '').trim() !== ''
    ? // Code points, not UTF-16 units: a cut surrogate pair fails in Postgres.
      // Postgres text cannot hold NUL either: one such value would fail the whole page.
      Array.from(v.replaceAll('\0', '').trim()).slice(0, max).join('')
    : null;

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const quantity = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000
    ? v
    : null;

const latest = (...vs: unknown[]): Date | null => {
  const ms = vs.map(num).filter((v): v is number => v !== null);
  return ms.length > 0 ? new Date(Math.max(...ms)) : null;
};

/**
 * Exported for tests. V2 filterProducts page: approved items are contents
 * with `variants` (one product per variant barcode), unapproved items are
 * flat. An empty page may carry `content: null`. Items without a barcode are
 * skipped.
 */
export function parseProductPage(
  body: unknown,
  source: TrendyolProductSource = 'approved',
): TrendyolProductPage {
  const b = body as {
    content?: unknown;
    totalPages?: unknown;
    totalElements?: unknown;
  } | null;
  if (
    b &&
    typeof b === 'object' &&
    (b.content === null || b.content === undefined) &&
    (Number(b.totalElements) === 0 || Number(b.totalPages) === 0)
  ) {
    return { items: [], totalPages: 0 };
  }
  if (!b || !Array.isArray(b.content)) {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items: TrendyolProduct[] = [];
  for (const raw of b.content as (Record<string, unknown> | null)[]) {
    if (!raw || typeof raw !== 'object') continue;
    const variants = Array.isArray(raw.variants)
      ? (raw.variants as (Record<string, unknown> | null)[])
      : null;
    if (variants) {
      for (const v of variants) {
        if (!v || typeof v !== 'object') continue;
        const barcode = str(v.barcode, 50);
        if (!barcode) continue;
        const stock = obj(v.stock);
        const price = obj(v.price);
        const archived =
          typeof v.archived === 'boolean'
            ? v.archived
            : typeof raw.archived === 'boolean'
              ? raw.archived
              : undefined;
        const onSale =
          typeof v.onSale === 'boolean'
            ? v.onSale
            : typeof raw.onSale === 'boolean'
              ? raw.onSale
              : undefined;
        items.push({
          barcode,
          stockCode: str(v.stockCode, 100),
          title: str(raw.title, 250),
          productMainId: str(raw.productMainId, 100),
          approved: true,
          ...(archived !== undefined ? { archived } : {}),
          ...(onSale !== undefined ? { onSale } : {}),
          lastUpdateDate: latest(
            raw.lastModifiedDate,
            v.sellerModifiedDate,
            stock?.lastModifiedDate,
          ),
          vatRate: num(v.vatRate),
          quantity: quantity(stock?.quantity),
          salePrice: priceString(price?.salePrice),
          listPrice: priceString(price?.listPrice),
          images: imageUrls(v.images, raw.images),
        });
      }
      continue;
    }
    const barcode = str(raw.barcode, 50);
    if (!barcode) continue;
    const archived =
      typeof raw.archived === 'boolean' ? raw.archived : undefined;
    const onSale = typeof raw.onSale === 'boolean' ? raw.onSale : undefined;
    items.push({
      barcode,
      stockCode: str(raw.stockCode, 100),
      title: str(raw.title, 250),
      productMainId: str(raw.productMainId, 100),
      approved:
        typeof raw.approved === 'boolean'
          ? raw.approved
          : source === 'approved',
      ...(archived !== undefined ? { archived } : {}),
      ...(onSale !== undefined ? { onSale } : {}),
      lastUpdateDate: latest(
        raw.lastUpdateDate,
        raw.lastPriceChangeDate,
        raw.lastStockChangeDate,
      ),
      vatRate: num(raw.vatRate),
      quantity: quantity(raw.quantity),
      salePrice: priceString(raw.salePrice),
      listPrice: priceString(raw.listPrice),
      images: imageUrls(raw.images),
    });
  }
  const tp = Number(b.totalPages);
  return {
    items,
    totalPages: Number.isInteger(tp) && tp >= 0 ? Math.min(tp, 10_000) : 0,
  };
}

/** Only https, or http to a loopback host (tests with a fake server). */
export function trendyolBaseUrl(value: string | undefined): string {
  if (!value) return DEFAULT_BASE;
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('TRENDYOL_API_BASE https olmalı');
  }
  return value.replace(/\/+$/, '');
}

/** Trendyol shipment package status → local order status (ORD-01 names). */
const PACKAGE_STATUS: Readonly<Record<string, OrderStatus>> = {
  awaiting: 'awaiting',
  created: 'created',
  picking: 'picking',
  invoiced: 'invoiced',
  unpacked: 'unpacked',
  repack: 'repack',
  shipped: 'shipped',
  atcollectionpoint: 'at_collection_point',
  delivered: 'delivered',
  undelivered: 'undelivered',
  cancelled: 'cancelled',
  unsupplied: 'unsupplied',
  returned: 'returned',
};

export interface TrendyolPackageLine {
  externalLineId: string;
  barcode: string | null;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  discount: string;
  vatRate: string | null;
  lineTotal: string;
}

export interface TrendyolPackage {
  /** shipmentPackageId: one local order per package (an order may be split). */
  packageId: string;
  orderNumber: string;
  status: OrderStatus;
  currency: string;
  subtotal: string;
  discountTotal: string;
  channelDiscountTotal: string;
  total: string;
  orderedAt: Date;
  lastModifiedAt: Date | null;
  lines: TrendyolPackageLine[];
  /** SHP-02: null until Trendyol assigns a cargo tracking number. */
  cargo: TrendyolCargo | null;
  /** CRM-01: null without a Trendyol customer id. Personal data: never log. */
  customer: TrendyolCustomer | null;
}

export interface TrendyolCustomer {
  externalCustomerId: string;
  city: string | null;
  district: string | null;
  pii: CustomerPii;
}

export interface TrendyolCargo {
  provider: string | null;
  trackingNo: string;
  /** https only; otherwise null. */
  trackingUrl: string | null;
}

export interface TrendyolLabel {
  format: 'PDF' | 'ZPL';
  /** PDF: raw bytes; ZPL: UTF-8 text bytes. */
  content: Buffer;
}

/** Same rule as the SQL CHECK orders_cargo_valid. */
export const TRACKING_NO = /^[A-Za-z0-9-]{1,100}$/;
/** Labels are a few KB; anything far larger is not a label. */
const MAX_LABEL_BYTES = 2_000_000;

function parseCargo(raw: Record<string, unknown>): TrendyolCargo | null {
  const t = raw.cargoTrackingNumber;
  const trackingNo =
    typeof t === 'number' && Number.isSafeInteger(t) && t > 0
      ? String(t)
      : typeof t === 'string' && TRACKING_NO.test(t.trim())
        ? t.trim()
        : null;
  if (!trackingNo) return null;
  // Same rule as the orders_cargo_valid CHECK: a value it would reject must be
  // dropped here, or the order transaction fails on every sync run.
  const rawLink =
    typeof raw.cargoTrackingLink === 'string'
      ? raw.cargoTrackingLink.trim()
      : '';
  let trackingUrl: string | null = null;
  if (
    rawLink.length > 0 &&
    rawLink.length <= 500 &&
    /^https:\/\/[^\s\p{Cc}]+$/u.test(rawLink)
  ) {
    try {
      if (new URL(rawLink).protocol === 'https:') trackingUrl = rawLink;
    } catch {
      trackingUrl = null;
    }
  }
  return {
    provider: str(raw.cargoProviderName, 100),
    trackingNo,
    trackingUrl,
  };
}

/** Exported for tests. `{data: [{label, format}]}`; PDF label is base64. */
export function parseLabel(body: unknown): TrendyolLabel {
  const data = (body as { data?: unknown } | null)?.data;
  const first = Array.isArray(data)
    ? (data[0] as Record<string, unknown>)
    : null;
  const label = first && typeof first === 'object' ? first.label : null;
  const format =
    first && typeof first.format === 'string'
      ? first.format.toUpperCase()
      : null;
  if (
    typeof label !== 'string' ||
    label === '' ||
    label.length > MAX_LABEL_BYTES * 2 ||
    (format !== 'PDF' && format !== 'ZPL')
  ) {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  if (format === 'ZPL') {
    return { format, content: Buffer.from(label, 'utf8') };
  }
  const content = Buffer.from(label, 'base64');
  if (
    content.length > MAX_LABEL_BYTES ||
    content.subarray(0, 5).toString('latin1') !== '%PDF-'
  ) {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  return { format, content };
}

export interface TrendyolPackagePage {
  items: TrendyolPackage[];
  totalPages: number;
  /** Packages dropped as invalid (unknown status, no lines, bad amounts). */
  invalid: number;
}

const idStr = (v: unknown): string | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0
    ? String(v)
    : typeof v === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(v)
      ? v
      : null;

function parsePackage(raw: Record<string, unknown>): TrendyolPackage | null {
  const packageId = idStr(raw.id ?? raw.shipmentPackageId);
  const orderNumber = idStr(raw.orderNumber);
  const st = str(raw.shipmentPackageStatus ?? raw.status, 40);
  const status = st ? PACKAGE_STATUS[st.toLowerCase()] : undefined;
  const od = raw.orderDate;
  if (!packageId || !orderNumber || !status) return null;
  if (typeof od !== 'number' || !Number.isFinite(od)) return null;
  const currency = str(raw.currencyCode, 3)?.toUpperCase() ?? 'TRY';
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const subtotal = priceString(raw.grossAmount);
  const total = priceString(raw.totalPrice);
  if (subtotal === null || total === null) return null;
  const lines: TrendyolPackageLine[] = [];
  for (const l of Array.isArray(raw.lines)
    ? (raw.lines as (Record<string, unknown> | null)[])
    : []) {
    if (!l || typeof l !== 'object') return null;
    const lineId = idStr(l.id);
    const q = l.quantity;
    const unitPrice = priceString(l.amount);
    const discount = priceString(l.discount ?? 0);
    const net = typeof l.price === 'number' ? l.price : null;
    if (
      !lineId ||
      typeof q !== 'number' ||
      !Number.isInteger(q) ||
      q < 1 ||
      q > 100_000 ||
      unitPrice === null ||
      discount === null ||
      net === null
    ) {
      return null;
    }
    const lineTotal = priceString(net * q);
    if (lineTotal === null) return null;
    const barcode = str(l.barcode, 50);
    // Trendyol sends literal "merchantSku" when the seller left the SKU blank.
    const rawSku = str(l.merchantSku, 100);
    const merchantSku =
      rawSku && rawSku.toLowerCase() !== 'merchantsku' ? rawSku : null;
    const vat = l.vatBaseAmount;
    lines.push({
      externalLineId: lineId,
      barcode,
      sku: merchantSku ?? barcode ?? lineId,
      name: str(l.productName, 300) ?? barcode ?? lineId,
      quantity: q,
      unitPrice,
      discount,
      vatRate:
        typeof vat === 'number' && Number.isFinite(vat) && vat >= 0 && vat < 100
          ? vat.toFixed(2)
          : null,
      lineTotal,
    });
  }
  if (lines.length === 0) return null;
  const lm = raw.lastModifiedDate;
  return {
    packageId,
    orderNumber,
    status,
    currency,
    subtotal,
    discountTotal: priceString(raw.totalDiscount ?? 0) ?? '0.00',
    channelDiscountTotal: priceString(raw.totalTyDiscount ?? 0) ?? '0.00',
    total,
    orderedAt: new Date(od),
    lastModifiedAt:
      typeof lm === 'number' && Number.isFinite(lm) ? new Date(lm) : null,
    lines,
    cargo: parseCargo(raw),
    customer: parseCustomer(raw),
  };
}

/** Exported for tests. Rejects a body without a content array; counts invalid packages. */
export function parsePackagePage(body: unknown): TrendyolPackagePage {
  const b = body as { content?: unknown; totalPages?: unknown } | null;
  if (!b || !Array.isArray(b.content)) {
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items: TrendyolPackage[] = [];
  let invalid = 0;
  for (const raw of b.content as (Record<string, unknown> | null)[]) {
    const p = raw && typeof raw === 'object' ? parsePackage(raw) : null;
    if (p) items.push(p);
    else invalid += 1;
  }
  const tp = Number(b.totalPages);
  return {
    items,
    totalPages: Number.isInteger(tp) && tp >= 0 ? Math.min(tp, 10_000) : 0,
    invalid,
  };
}

/** One unit of a returned order line (Trendyol claim item). */
export interface TrendyolClaimItem {
  claimId: string;
  claimItemId: string;
  orderNumber: string;
  /** Trendyol order line id: the local order item's externalLineId. */
  orderLineId: string;
  /** Trendyol claimItemStatus name, e.g. Created, WaitingInAction, Accepted, Rejected. */
  status: string;
}

export interface TrendyolClaimPage {
  items: TrendyolClaimItem[];
  totalPages: number;
  /** Claims or claim items skipped because a required field was missing or malformed. */
  invalid: number;
}

const CLAIM_STATUS = /^[A-Za-z]{1,40}$/;

/** Exported for tests. Every claim item is one unit; malformed ones are counted, not imported. */
export function parseClaimPage(body: unknown): TrendyolClaimPage {
  const b = body as {
    content?: unknown;
    totalPages?: unknown;
    totalElements?: unknown;
  } | null;
  // No claims: Trendyol may send an empty body or a page without `content`.
  if (
    b === null ||
    (b &&
      typeof b === 'object' &&
      (b.content === undefined || b.content === null) &&
      (Number(b.totalElements) === 0 || Number(b.totalPages) === 0))
  ) {
    return { items: [], totalPages: 0, invalid: 0 };
  }
  if (!b || !Array.isArray(b.content)) {
    log.warn(
      `Trendyol claims: unexpected page shape [${shape(body)}] content=${shape(b?.content)} totalElements=${typeof b?.totalElements}`,
    );
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items: TrendyolClaimItem[] = [];
  let invalid = 0;
  for (const raw of b.content as (Record<string, unknown> | null)[]) {
    const claimId = raw && typeof raw === 'object' ? idStr(raw.id) : null;
    const orderNumber =
      raw && typeof raw === 'object' ? idStr(raw.orderNumber) : null;
    if (!raw || !claimId || !orderNumber || !Array.isArray(raw.items)) {
      invalid += 1;
      continue;
    }
    for (const line of raw.items as (Record<string, unknown> | null)[]) {
      const orderLine =
        line && typeof line === 'object'
          ? (line.orderLine as Record<string, unknown> | null)
          : null;
      const orderLineId =
        orderLine && typeof orderLine === 'object' ? idStr(orderLine.id) : null;
      if (!line || !orderLineId || !Array.isArray(line.claimItems)) {
        invalid += 1;
        continue;
      }
      for (const ci of line.claimItems as (Record<string, unknown> | null)[]) {
        const claimItemId = ci && typeof ci === 'object' ? idStr(ci.id) : null;
        const st =
          ci && typeof ci === 'object'
            ? (ci.claimItemStatus as { name?: unknown } | null)
            : null;
        const status =
          st && typeof st === 'object' && typeof st.name === 'string'
            ? st.name
            : null;
        if (!claimItemId || !status || !CLAIM_STATUS.test(status)) {
          invalid += 1;
          continue;
        }
        items.push({ claimId, claimItemId, orderNumber, orderLineId, status });
      }
    }
  }
  const tp = Number(b.totalPages);
  return {
    items,
    totalPages: Number.isInteger(tp) && tp >= 0 ? Math.min(tp, 10_000) : 0,
    invalid,
  };
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

function parseAddress(raw: unknown): CustomerAddress | null {
  const a = obj(raw);
  if (!a) return null;
  const fullName =
    str(a.fullName, 200) ??
    ([str(a.firstName, 100), str(a.lastName, 100)].filter(Boolean).join(' ') ||
      null);
  const address =
    str(a.fullAddress, 500) ??
    ([str(a.address1, 250), str(a.address2, 250)].filter(Boolean).join(' ') ||
      null);
  return {
    fullName,
    address,
    city: str(a.city, 100),
    district: str(a.district, 100),
    postalCode: str(a.postalCode, 20),
    phone: str(a.phone, 30),
  };
}

/** CRM-01, exported for tests. Personal data only goes into the encrypted record. */
export function parseCustomer(
  raw: Record<string, unknown>,
): TrendyolCustomer | null {
  const externalCustomerId = idStr(raw.customerId);
  if (!externalCustomerId) return null;
  const shipping = parseAddress(raw.shipmentAddress);
  const inv = obj(raw.invoiceAddress);
  const invoiceBase = parseAddress(inv);
  return {
    externalCustomerId,
    city: shipping?.city ?? invoiceBase?.city ?? null,
    district: shipping?.district ?? invoiceBase?.district ?? null,
    pii: {
      firstName: str(raw.customerFirstName, 100),
      lastName: str(raw.customerLastName, 100),
      email: str(raw.customerEmail, 254),
      phone: shipping?.phone ?? null,
      shipping,
      invoice:
        inv && invoiceBase
          ? {
              ...invoiceBase,
              company: str(inv.company, 200),
              taxNumber: str(inv.taxNumber, 20),
              taxOffice: str(inv.taxOffice, 100),
            }
          : null,
    },
  };
}

export const CHANNEL_QUESTION_STATUSES = [
  'WAITING',
  'ANSWERED',
  'REPORTED',
  'REJECTED',
  'UNANSWERED',
] as const;

export type ChannelQuestionStatus = (typeof CHANNEL_QUESTION_STATUSES)[number];

/** Trendyol Q&A filter maximum page size. */
export const QUESTION_PAGE_MAX = 50;
/** Trendyol customer question id (numeric). */
export const QUESTION_ID = /^\d{1,19}$/;
export const ANSWER_MIN = 10;
export const ANSWER_MAX = 2000;

const QUESTION_STATUS: Readonly<Record<string, ChannelQuestionStatus>> = {
  WAITING_FOR_ANSWER: 'WAITING',
  ANSWERED: 'ANSWERED',
  REPORTED: 'REPORTED',
  REJECTED: 'REJECTED',
  UNANSWERED: 'UNANSWERED',
};

/**
 * Customer question read from Trendyol (KVKK: customerId and userName are
 * dropped at parse time and never stored or logged).
 */
export interface TrendyolQuestion {
  externalId: string;
  status: ChannelQuestionStatus;
  questionText: string;
  productName: string | null;
  productRef: string | null;
  productUrl: string | null;
  answerText: string | null;
  askedAt: Date;
  answeredAt: Date | null;
}

export interface TrendyolQuestionPage {
  items: TrendyolQuestion[];
  totalPages: number;
  /** Questions skipped because a required field was missing, malformed, or had an unknown status. */
  invalid: number;
}

/** Keeps only https URLs on trendyol.com or *.trendyol.com within the 1000-char column limit. */
function parseTrendyolQuestionUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 1000 ||
    !/^https:\/\/[^\s\\\p{Cc}]+$/u.test(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'trendyol.com' && !host.endsWith('.trendyol.com')) return null;
    if (host.startsWith('.')) return null;
    return trimmed;
  } catch {
    return null;
  }
}

const epochMs = (v: unknown): Date | null => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Exported for tests. Malformed items and unknown statuses are counted in
 * `invalid` and dropped; customerId and userName are never read or returned.
 */
export function parseQuestionPage(body: unknown): TrendyolQuestionPage {
  const b = body as {
    content?: unknown;
    totalPages?: unknown;
    totalElements?: unknown;
  } | null;
  if (
    b === null ||
    (b &&
      typeof b === 'object' &&
      (b.content === undefined || b.content === null) &&
      (Number(b.totalElements) === 0 || Number(b.totalPages) === 0))
  ) {
    return { items: [], totalPages: 0, invalid: 0 };
  }
  if (!b || !Array.isArray(b.content)) {
    log.warn(
      `Trendyol questions: unexpected page shape [${shape(body)}] content=${shape(b?.content)} totalElements=${typeof b?.totalElements}`,
    );
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const items: TrendyolQuestion[] = [];
  let invalid = 0;
  for (const raw of b.content as (Record<string, unknown> | null)[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      invalid += 1;
      continue;
    }
    const externalId = idStr(raw.id);
    const rawStatus =
      typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : '';
    const status = Object.hasOwn(QUESTION_STATUS, rawStatus)
      ? QUESTION_STATUS[rawStatus]
      : undefined;
    const questionText = str(raw.text, 5000);
    const askedAt = epochMs(raw.creationDate);
    if (!externalId || !status || !questionText || !askedAt) {
      invalid += 1;
      continue;
    }
    const ans = obj(raw.answer);
    const answerText = ans ? str(ans.text, 5000) : null;
    const answeredAt = answerText ? epochMs(ans?.creationDate) : null;
    items.push({
      externalId,
      status,
      questionText,
      productName: str(raw.productName, 500),
      productRef: str(raw.productMainId, 120),
      productUrl: parseTrendyolQuestionUrl(raw.webUrl),
      answerText,
      askedAt,
      answeredAt,
    });
  }
  const tp = Number(b.totalPages);
  return {
    items,
    totalPages: Number.isInteger(tp) && tp >= 0 ? Math.min(tp, 10_000) : 0,
    invalid,
  };
}

/** Trendyol buybox-information accepts at most 10 barcodes per request. */
export const BUYBOX_BATCH_MAX = 10;

export interface TrendyolBuyboxItem {
  barcode: string;
  buyboxOrder: number | null;
  buyboxPrice: string | null;
  secondPrice: string | null;
  thirdPrice: string | null;
  hasMultipleSeller: boolean | null;
}

export interface TrendyolBuyboxResult {
  items: TrendyolBuyboxItem[];
  /** Records dropped because malformed, unrequested, or duplicated. */
  invalid: number;
}

const PG_INT_MAX = 2_147_483_647;

const positiveInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= PG_INT_MAX
    ? v
    : null;

/** Positive number → "123.45" (> 0, ≤ NUMERIC(12,2)); anything else null. */
export function positivePriceString(v: unknown): string | null {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    v <= 0 ||
    v > 9_999_999_999.99
  ) {
    return null;
  }
  const rounded = Math.round(v * 100) / 100;
  if (rounded <= 0 || rounded > 9_999_999_999.99) return null;
  return rounded.toFixed(2);
}

/**
 * Exported for tests. Parses `{ buyboxInfo: [...] }` against `requestedBarcodes`.
 * Unrequested, malformed, or duplicate barcode records are counted in `invalid`
 * and dropped; missing or out-of-range fields are stored as `null`.
 */
export function parseBuyboxInfo(
  body: unknown,
  requestedBarcodes: readonly string[],
): TrendyolBuyboxResult {
  if (body === null) return { items: [], invalid: 0 };
  const b = body as { buyboxInfo?: unknown } | null;
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    log.warn(`Trendyol buybox: unexpected body shape [${shape(body)}]`);
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  if (b.buyboxInfo === null) return { items: [], invalid: 0 };
  if (!Array.isArray(b.buyboxInfo)) {
    log.warn(
      `Trendyol buybox: unexpected buyboxInfo shape [${shape(b.buyboxInfo)}]`,
    );
    throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
  }
  const requested = new Set(requestedBarcodes);
  const seen = new Set<string>();
  const items: TrendyolBuyboxItem[] = [];
  let invalid = 0;

  for (const raw of b.buyboxInfo as (Record<string, unknown> | null)[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      invalid += 1;
      continue;
    }
    const barcode = str(raw.barcode, 100);
    if (!barcode || !requested.has(barcode) || seen.has(barcode)) {
      invalid += 1;
      continue;
    }
    seen.add(barcode);
    items.push({
      barcode,
      buyboxOrder: positiveInt(raw.buyboxOrder),
      buyboxPrice: positivePriceString(raw.buyboxPrice),
      secondPrice: positivePriceString(raw.secondBuyboxPrice),
      thirdPrice: positivePriceString(raw.thirdBuyboxPrice),
      hasMultipleSeller:
        typeof raw.hasMultipleSeller === 'boolean'
          ? raw.hasMultipleSeller
          : null,
    });
  }

  return { items, invalid };
}
