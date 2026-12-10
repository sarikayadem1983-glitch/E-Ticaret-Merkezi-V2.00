import {
  ProviderError,
  type CancelRequest,
  type EInvoiceProvider,
  type InvoiceKindCode,
  type IssueRequest,
  type IssueResult,
  type ProviderCredentials,
  type ProviderMode,
  type TaxpayerInfo,
} from './e-invoice-provider.js';

/**
 * Test ve dev için sahte entegratör: ağ yok, gerçek belge yok.
 * `taxpayers` ile e-Fatura mükellefi VKN'leri, `failNext` ile hata senaryoları verilir.
 */
export class FakeEInvoiceProvider implements EInvoiceProvider {
  readonly code = 'fake';
  readonly issued: IssueRequest[] = [];
  readonly cancelled: CancelRequest[] = [];
  private seq = 0;
  failNext: ProviderError | null = null;

  constructor(private readonly taxpayers: Record<string, string> = {}) {}

  checkConnection(creds: ProviderCredentials): Promise<{ ok: true; mode: ProviderMode }> {
    return Promise.resolve({ ok: true, mode: creds.mode });
  }

  taxpayerAlias(_creds: ProviderCredentials, taxId: string): Promise<TaxpayerInfo | null> {
    const alias = this.taxpayers[taxId.replace(/\D/g, '')];
    return Promise.resolve(alias ? { alias } : null);
  }

  async issue(creds: ProviderCredentials, req: IssueRequest): Promise<IssueResult> {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    const tp = await this.taxpayerAlias(creds, req.customer.taxId ?? '');
    const kind: InvoiceKindCode = tp ? 'efatura' : 'earsiv';
    this.issued.push(req);
    this.seq += 1;
    return {
      kind,
      alias: tp?.alias ?? null,
      providerInvoiceId: `FAKE${String(this.seq).padStart(13, '0')}`,
      uuid: req.uuid,
      prefix: kind === 'efatura' ? 'EFT' : 'ARS',
      status: 'FAKE',
      mode: creds.mode,
    };
  }

  async cancel(_creds: ProviderCredentials, req: CancelRequest): Promise<{ cancelled: true }> {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    this.cancelled.push(req);
    return { cancelled: true };
  }

  permanentUrl(_creds: ProviderCredentials, kind: InvoiceKindCode, uuid: string): Promise<string> {
    return Promise.resolve(`https://fake.invalid/${kind}/${encodeURIComponent(uuid)}.pdf`);
  }
}
