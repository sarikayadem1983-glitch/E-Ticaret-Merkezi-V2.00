/**
 * EFT-04: Marketplace invoice link delivery adapters (Trendyol & Hepsiburada).
 * Fail-closed: live HTTP calls are refused unless `allowLive === true`
 * (`EINVOICE_LIVE_SEND_LINK=true`), so development/CI never mutates live marketplaces.
 */

const REQUEST_TIMEOUT_MS = 20_000;
const TRENDYOL_INVOICE_NO_RE = /^[A-Za-z0-9]{3}20[2-9][0-9]\d{9}$/;
const TRENDYOL_PKG_RE = /^[0-9]{1,20}$/;
const HB_PKG_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;

export type InvoiceLinkErrorCode =
  | 'LIVE_SEND_DISABLED'
  | 'INVALID_INVOICE_LINK'
  | 'INVALID_PACKAGE_ID'
  | 'CHANNEL_CREDENTIALS_INCOMPLETE'
  | 'CHANNEL_SEND_FAILED';

export class InvoiceLinkError extends Error {
  constructor(
    readonly code: InvoiceLinkErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InvoiceLinkError';
  }
}

export interface InvoiceLinkSendInput {
  invoiceLink: string;
  shipmentPackageId: string;
  invoiceNumber: string | null;
  invoiceDate: Date;
  credentials: Readonly<Record<string, string>>;
}

export interface InvoiceLinkSendResult {
  channel: string;
  shipmentPackageId: string;
  alreadyLinked: boolean;
}

export interface InvoiceLinkSender {
  readonly channel: string;
  send(input: InvoiceLinkSendInput): Promise<InvoiceLinkSendResult>;
}

/** Validates that the invoice link is a safe public HTTPS URL (no credentials, no custom port, no loopback/private IP). */
export function assertSafeInvoiceLink(raw: string): string {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 1000) {
    throw new InvoiceLinkError('INVALID_INVOICE_LINK', 'Geçerli bir HTTPS fatura bağlantısı gerekli');
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new InvoiceLinkError('INVALID_INVOICE_LINK', 'Geçerli bir HTTPS fatura bağlantısı gerekli');
  }
  if (
    u.protocol !== 'https:' ||
    u.username !== '' ||
    u.password !== '' ||
    u.port !== '' ||
    PRIVATE_HOST_RE.test(u.hostname) ||
    !u.hostname.includes('.')
  ) {
    throw new InvoiceLinkError(
      'INVALID_INVOICE_LINK',
      'Fatura bağlantısı geçerli bir genel HTTPS adresi olmalı',
    );
  }
  return u.toString();
}

export interface SenderOptions {
  allowLive: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Trendyol: POST /integration/sellers/{sellerId}/seller-invoice-links
 * 409 or already-linked response is treated as idempotent success.
 */
export class TrendyolInvoiceLinkSender implements InvoiceLinkSender {
  readonly channel = 'trendyol';
  private readonly allowLive: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: SenderOptions) {
    this.allowLive = opts.allowLive;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async send(input: InvoiceLinkSendInput): Promise<InvoiceLinkSendResult> {
    const link = assertSafeInvoiceLink(input.invoiceLink);
    const pkg = String(input.shipmentPackageId ?? '').trim();
    if (!TRENDYOL_PKG_RE.test(pkg)) {
      throw new InvoiceLinkError('INVALID_PACKAGE_ID', 'Trendyol paket numarası sayısal olmalı');
    }
    if (!this.allowLive) {
      throw new InvoiceLinkError(
        'LIVE_SEND_DISABLED',
        'Canlı pazaryerine fatura linki gönderimi kapalı (EINVOICE_LIVE_SEND_LINK=true gerekli)',
      );
    }

    const sellerId = (input.credentials.supplierId ?? input.credentials.sellerId ?? '').trim();
    const apiKey = (input.credentials.apiKey ?? '').trim();
    const apiSecret = (input.credentials.apiSecret ?? '').trim();
    if (!sellerId || !apiKey || !apiSecret) {
      throw new InvoiceLinkError('CHANNEL_CREDENTIALS_INCOMPLETE', 'Trendyol API bilgileri eksik');
    }

    const body: Record<string, unknown> = {
      invoiceLink: link,
      shipmentPackageId: Number(pkg),
      invoiceDateTime: input.invoiceDate.getTime(),
    };
    const invNo = String(input.invoiceNumber ?? '').trim();
    if (TRENDYOL_INVOICE_NO_RE.test(invNo)) {
      body.invoiceNumber = invNo;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(
        `https://apigw.trendyol.com/integration/sellers/${encodeURIComponent(sellerId)}/seller-invoice-links`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64')}`,
            'User-Agent': `${sellerId} - SelfIntegration`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      throw new InvoiceLinkError('CHANNEL_SEND_FAILED', 'Trendyol API bağlantısı başarısız');
    }

    if (!res.ok) {
      let text = '';
      try {
        text = await res.text();
      } catch {
        text = '';
      }
      if (res.status === 409 || /already|zaten|mevcut/i.test(text)) {
        return { channel: this.channel, shipmentPackageId: pkg, alreadyLinked: true };
      }
      throw new InvoiceLinkError(
        'CHANNEL_SEND_FAILED',
        `Trendyol fatura linki gönderilemedi (HTTP ${res.status})`,
      );
    }

    return { channel: this.channel, shipmentPackageId: pkg, alreadyLinked: false };
  }
}

/**
 * Hepsiburada: POST /packages/merchantid/{merchantId}/packagenumber/{packageId}/invoice
 * 409 or already-linked response is treated as idempotent success.
 */
export class HepsiburadaInvoiceLinkSender implements InvoiceLinkSender {
  readonly channel = 'hepsiburada';
  private readonly allowLive: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: SenderOptions) {
    this.allowLive = opts.allowLive;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async send(input: InvoiceLinkSendInput): Promise<InvoiceLinkSendResult> {
    const link = assertSafeInvoiceLink(input.invoiceLink);
    const pkg = String(input.shipmentPackageId ?? '').trim();
    if (!HB_PKG_RE.test(pkg)) {
      throw new InvoiceLinkError('INVALID_PACKAGE_ID', 'Hepsiburada paket numarası geçersiz');
    }
    if (!this.allowLive) {
      throw new InvoiceLinkError(
        'LIVE_SEND_DISABLED',
        'Canlı pazaryerine fatura linki gönderimi kapalı (EINVOICE_LIVE_SEND_LINK=true gerekli)',
      );
    }

    const merchantId = (input.credentials.merchantId ?? '').trim();
    const username = (input.credentials.username ?? merchantId).trim();
    const password = (input.credentials.password ?? input.credentials.apiSecret ?? '').trim();
    if (!merchantId || !username || !password) {
      throw new InvoiceLinkError(
        'CHANNEL_CREDENTIALS_INCOMPLETE',
        'Hepsiburada API bilgileri eksik',
      );
    }

    let res: Response;
    try {
      res = await this.fetchImpl(
        `https://oms-external.hepsiburada.com/packages/merchantid/${encodeURIComponent(merchantId)}/packagenumber/${encodeURIComponent(pkg)}/invoice`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`,
            'User-Agent': `${username} - SelfIntegration`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ invoiceLink: link }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      throw new InvoiceLinkError('CHANNEL_SEND_FAILED', 'Hepsiburada API bağlantısı başarısız');
    }

    if (!res.ok) {
      let text = '';
      try {
        text = await res.text();
      } catch {
        text = '';
      }
      if (res.status === 409 || /already|zaten|mevcut/i.test(text)) {
        return { channel: this.channel, shipmentPackageId: pkg, alreadyLinked: true };
      }
      throw new InvoiceLinkError(
        'CHANNEL_SEND_FAILED',
        `Hepsiburada fatura linki gönderilemedi (HTTP ${res.status})`,
      );
    }

    return { channel: this.channel, shipmentPackageId: pkg, alreadyLinked: false };
  }
}
