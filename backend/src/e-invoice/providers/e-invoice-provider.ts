import type { InvoiceLine, InvoiceProfile, Party } from '../engine/invoice-calc.js';

/**
 * Özel entegratör soyutlaması (EFT-01, docs/E_INVOICE_ENGINE.md §3).
 * Uygulamalar: `TrendyolEfaturamProvider` (FaturaKes `lib/efaturam.js` uyarlaması), `FakeEInvoiceProvider` (test/dev).
 * Kimlik bilgisi saklama/şifreleme bu katmanda değildir; çağıran servis çözülmüş bilgiyi verir.
 */

export type InvoiceKindCode = 'efatura' | 'earsiv';
export type ProviderMode = 'test' | 'live';

export interface ProviderCredentials {
  email: string;
  password: string;
  mode: ProviderMode;
  /** e-Arşiv / e-Fatura için 3 karakterli seri (API kaynağı WEB). */
  prefixEarsiv?: string;
  prefixEfatura?: string;
  /** İnternet satışı e-Arşiv için kargo taşıyıcısı (yoksa varsayılan). */
  carrierTaxId?: string;
  carrierName?: string;
}

export interface IssueRequest {
  /** Yerel fatura numarası; entegratöre `localReferenceId` olarak gider. */
  localReference: string;
  /** ETTN; tekrar denemede aynı kalır (entegratör tarafında çift belgeyi önler). */
  uuid: string;
  /** YYYY-MM-DD */
  date: string;
  profile: InvoiceProfile;
  /** EFT-03: SATIS (default) or IADE (credit note). */
  invoiceType?: 'SATIS' | 'IADE';
  customer: Party;
  lines: InvoiceLine[];
  note?: string;
  orderNumber?: string;
  /** Pazaryeri kodu (trendyol, hepsiburada, …): internet satışı ödeme bilgisi için. */
  marketplace?: string;
  marketplaceName?: string;
}

export interface IssueResult {
  kind: InvoiceKindCode;
  alias: string | null;
  providerInvoiceId: string;
  uuid: string;
  prefix: string;
  status?: string;
  mode: ProviderMode;
}

export interface TaxpayerInfo {
  alias: string;
  title?: string;
}

/**
 * Entegratör hatası. `phase: 'prepare'` → belge gönderilmedi (kesin başarısız);
 * `httpStatus` 4xx → kesin ret; diğerleri sonuç belirsiz (issuance-state `failIssue`).
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    public phase: 'prepare' | 'send' = 'send',
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface CancelRequest {
  kind: InvoiceKindCode;
  uuid: string;
  providerInvoiceId: string | null;
  reason: string;
}

export interface EInvoiceProvider {
  readonly code: string;
  checkConnection(creds: ProviderCredentials): Promise<{ ok: true; mode: ProviderMode }>;
  taxpayerAlias(creds: ProviderCredentials, taxId: string): Promise<TaxpayerInfo | null>;
  issue(creds: ProviderCredentials, req: IssueRequest): Promise<IssueResult>;
  cancel(creds: ProviderCredentials, req: CancelRequest): Promise<{ cancelled: true }>;
  permanentUrl(creds: ProviderCredentials, kind: InvoiceKindCode, uuid: string): Promise<string>;
}
