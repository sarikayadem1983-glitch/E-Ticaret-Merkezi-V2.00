import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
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
 * Trendyol e-Faturam istemcisi (EFT-01). FaturaKes `lib/efaturam.js` (SHA-256 8fb8024b828b) uyarlaması.
 * Farklar: modül düzeyinde global oturum yok (örnek başına, kimlik bilgisine göre önbellek);
 * `fetch` enjekte edilir; tutarlar Decimal'den kuruşa çevrilir; canlı ortam yalnızca
 * `allowLive: true` ile (EINVOICE_LIVE_CALLS, kullanıcı onayı) açılır — varsayılan kapalı.
 * Entegratör erişimi yalnız portalda tanımlı IPv4'lerden yapılabilir (aksi 403).
 */

export const EFATURAM_HOSTS: Record<ProviderMode, string> = {
  live: 'https://apigateway.trendyolecozum.com',
  test: 'https://stage-apigateway.trendyolefaturam.com',
};
const TIMEOUT_MS = 30_000;

export const PURCHASE_URLS: Record<string, string> = {
  trendyol: 'https://www.trendyol.com',
  hepsiburada: 'https://www.hepsiburada.com',
  amazon: 'https://www.amazon.com.tr',
  n11: 'https://www.n11.com',
  pazarama: 'https://www.pazarama.com',
  temu: 'https://www.temu.com',
  teknosa: 'https://www.teknosa.com',
  pttavm: 'https://www.pttavm.com',
};

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface EfaturamOptions {
  fetch?: FetchFn;
  /** Canlı (gerçek fatura) ortamına izin; varsayılan false. */
  allowLive?: boolean;
  now?: () => number;
}

interface Session {
  key: string;
  token: string;
  companyId: number;
  userId: number;
  exp: number;
}

/** 3 karakterli seri; geçersizse varsayılan. */
export function normPrefix(v: unknown, def: string): string {
  const p = (typeof v === 'string' ? v : '').trim().toUpperCase();
  return /^[A-Z0-9]{3}$/.test(p) ? p : def;
}

/** TL (2 haneli ondalık dize) → kuruş tam sayı. */
export const kurus = (tl: unknown): number => {
  try {
    const d = new Prisma.Decimal(typeof tl === 'string' || typeof tl === 'number' ? tl : 0);
    return d.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  } catch {
    return 0;
  }
};

function splitName(full: string | undefined): { name: string; surname: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { name: parts[0] ?? '', surname: '' };
  return { name: parts.slice(0, -1).join(' '), surname: parts[parts.length - 1] };
}

const digits = (v: string | undefined): string => (v ?? '').replace(/\D/g, '');

/** e-Faturam belge isteği gövdesi (saf; test edilebilir). */
export function buildEfaturamPayload(
  req: IssueRequest,
  session: { companyId: number; userId: number },
  opts: { kind: InvoiceKindCode; alias?: string | null; creds: Pick<ProviderCredentials, 'prefixEarsiv' | 'prefixEfatura' | 'carrierTaxId' | 'carrierName'> },
): Record<string, unknown> {
  const { kind, alias, creds } = opts;
  const prefix = kind === 'efatura' ? normPrefix(creds.prefixEfatura, 'EFT') : normPrefix(creds.prefixEarsiv, 'ARS');
  const c = req.customer ?? {};
  const taxId = digits(c.taxId) || '11111111111';
  const isCompany = taxId.length === 10;
  const { name, surname } = splitName(c.name);

  const lines = req.lines.map((l) => {
    const taxable = kurus(l.lineNet);
    const tax = kurus(l.lineVat);
    const qty = Number(l.quantity) || 1;
    const pct = Math.round(Number(l.vatRate) || 0);
    return {
      unitCode: 'C62',
      quantity: qty,
      itemName: (l.name || 'Ürün').slice(0, 250),
      unitPriceAmount: Math.round((taxable / qty) * 100) / 100,
      totalAmount: taxable,
      taxableAmount: taxable,
      taxAmount: tax,
      taxPercent: pct,
      taxName: 'KDV',
      taxCode: '0015',
      totalDiscountAmount: 0,
      totalTax: {
        totalTaxAmount: tax,
        subTotalTaxes: [{ taxableAmount: taxable, taxAmount: tax, taxType: 'KDV', percent: pct, name: 'KDV' }],
      },
    };
  });

  const byRate = new Map<number, { taxableAmount: number; taxAmount: number }>();
  for (const l of lines) {
    const r = byRate.get(l.taxPercent) ?? { taxableAmount: 0, taxAmount: 0 };
    r.taxableAmount += l.taxableAmount;
    r.taxAmount += l.taxAmount;
    byRate.set(l.taxPercent, r);
  }
  const net = lines.reduce((a, l) => a + l.taxableAmount, 0);
  const vat = lines.reduce((a, l) => a + l.taxAmount, 0);

  const payload: Record<string, unknown> = {
    autoInvoiceId: true,
    companyId: session.companyId,
    userId: session.userId,
    source: 'WEB',
    prefix,
    localReferenceId: req.localReference.slice(0, 127),
    notes: [req.note].filter(Boolean),
    recipientInfo: {
      taxId,
      countryCode: 'TR',
      city: c.city ?? '',
      district: c.district || c.city || '',
      address: c.address ?? '',
      ...(c.phone ? { phone: c.phone } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(isCompany ? { name: c.name ?? '', taxOffice: c.taxOffice ?? '' } : { name, surname }),
    },
    currencyInfo: { currency: 'TRY' },
    invoiceInfo: {
      invoiceType:
        kind === 'efatura'
          ? req.invoiceType === 'IADE'
            ? 'TEMELFATURA'
            : req.profile === 'TICARIFATURA'
              ? 'TICARIFATURA'
              : 'TEMELFATURA'
          : 'EARSIVFATURA',
      invoiceTypeCode: req.invoiceType === 'IADE' ? 'IADE' : 'SATIS',
      ...(req.uuid ? { invoiceUuid: req.uuid } : {}),
    },
    invoiceLines: lines,
    totalTax: {
      totalTaxAmount: vat,
      subTotalTaxes: [...byRate.entries()].map(([percent, r]) => ({ ...r, taxType: 'KDV', percent, name: 'KDV' })),
    },
    invoiceTotal: {
      lineExtensionAmount: net,
      taxExclusiveAmount: net,
      taxInclusiveAmount: net + vat,
      payableAmount: net + vat,
      allowanceTotalAmount: 0,
    },
  };
  if (req.orderNumber) payload.orderInfo = { orderId: req.orderNumber, orderDate: req.date };
  if (kind === 'efatura') {
    payload.targetAlias = alias;
  } else if (req.marketplace && PURCHASE_URLS[req.marketplace]) {
    payload.paymentInfo = {
      purchaseUrl: PURCHASE_URLS[req.marketplace],
      paymentAgentName: req.marketplaceName || req.marketplace,
      paymentMeans: 'CREDIT_CARD',
      paymentType: 'KREDIKARTI/BANKAKARTI',
      paymentDate: new Date(`${req.date}T12:00:00+03:00`).toISOString(),
    };
    payload.deliveryInfo = {
      carrierTaxId: creds.carrierTaxId || '9860008925',
      carrierName: creds.carrierName || 'YURTİÇİ KARGO SERVİSİ A.Ş.',
      sentAt: req.date,
    };
  }
  return payload;
}

function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(part, 'base64').toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function findClaim(obj: unknown, names: string[], depth = 0): unknown {
  if (!obj || typeof obj !== 'object' || depth > 5) return undefined;
  const rec = obj as Record<string, unknown>;
  for (const n of names) if (rec[n] !== undefined && rec[n] !== null && rec[n] !== '') return rec[n];
  for (const v of Object.values(rec)) {
    const found = findClaim(v, names, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

type Json = Record<string, unknown> | unknown[] | string | number | null;

export class TrendyolEfaturamProvider implements EInvoiceProvider {
  readonly code = 'trendyol-efaturam';
  private readonly fetchFn: FetchFn;
  private readonly allowLive: boolean;
  private readonly now: () => number;
  private readonly sessions = new Map<string, Session>();

  constructor(opts: EfaturamOptions = {}) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.allowLive = opts.allowLive ?? false;
    this.now = opts.now ?? Date.now;
  }

  private host(creds: ProviderCredentials): string {
    if (creds.mode === 'live' && !this.allowLive) {
      throw new ProviderError('Canlı e-Faturam çağrısı kapalı (EINVOICE_LIVE_CALLS=false).', undefined, 'prepare');
    }
    return EFATURAM_HOSTS[creds.mode === 'live' ? 'live' : 'test'];
  }

  private assertCreds(creds: ProviderCredentials): void {
    if (!creds.email?.trim() || !creds.password) {
      throw new ProviderError('Trendyol e-Faturam e-posta ve şifresi eksik.', 400, 'prepare');
    }
  }

  private async request(
    creds: ProviderCredentials,
    method: 'GET' | 'POST',
    path: string,
    o: { token?: string; body?: unknown; accept?: string } = {},
  ): Promise<{ data: Json; headers: Headers }> {
    const url = this.host(creds) + path;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers: {
          Accept: o.accept ?? 'application/json, application/problem+json',
          ...(o.body ? { 'Content-Type': 'application/json' } : {}),
          ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
        },
        body: o.body ? JSON.stringify(o.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new ProviderError(`e-Faturam bağlantısı kurulamadı: ${(err as Error).message}`);
    }
    const text = await res.text();
    let data: Json = null;
    try {
      data = text ? (JSON.parse(text) as Json) : null;
    } catch {
      data = text || null;
    }
    if (!res.ok) throw new ProviderError(`e-Faturam: ${this.errorMessage(res.status, data, text)}`, res.status);
    return { data, headers: res.headers };
  }

  private errorMessage(status: number, data: Json, text: string): string {
    if (status === 401) return 'giriş bilgileri hatalı veya oturum süresi doldu.';
    if (status === 403 && (!data || typeof data === 'string')) {
      return 'Erişim engellendi (403). Sunucu IP adresi e-Faturam entegrasyonunda tanımlı olmalı.';
    }
    const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    const pick = (k: string) => (typeof d[k] === 'string' ? d[k] : '');
    let msg = pick('detail') || pick('title') || pick('message') || text.slice(0, 300);
    const list = (k: string) =>
      Array.isArray(d[k]) ? (d[k] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const errs = list('errors').map((e) => str(e.message) || str(e.detail) || JSON.stringify(e));
    const viol = list('violations').map((v) => `${str(v.field)}: ${str(v.message)}`);
    if (errs.length) msg += ' ' + errs.join('; ');
    if (viol.length) msg += ' ' + viol.join('; ');
    return msg.slice(0, 500);
  }

  private async login(creds: ProviderCredentials): Promise<Session> {
    this.assertCreds(creds);
    // Anahtar: mod + e-posta + parola özeti → farklı/yanlış parola önbellekteki oturumu kullanamaz.
    const key = this.sessionKey(creds);
    for (const [k, v] of this.sessions) if (v.exp <= this.now()) this.sessions.delete(k);
    const cached = this.sessions.get(key);
    if (cached && cached.exp > this.now() + 60_000) return cached;

    const { data, headers } = await this.request(creds, 'POST', '/api/auth/signin', {
      body: { email: creds.email.trim(), password: creds.password },
    });
    let token =
      headers.get('access-token') ??
      headers.get('access_token') ??
      headers.get('x-access-token') ??
      headers.get('authorization') ??
      '';
    token = token.replace(/^Bearer\s+/i, '');
    if (!token) {
      const t = findClaim(data, ['accessToken', 'access_token', 'token']);
      token = typeof t === 'string' ? t : '';
    }
    if (!token) throw new ProviderError('e-Faturam: giriş başarılı ama erişim anahtarı alınamadı.');

    const claims = decodeJwt(token);
    const privs = claims.privs && typeof claims.privs === 'object' ? Object.keys(claims.privs) : [];
    const privKey = privs.find((k) => /^\d+$/.test(k));
    const companyId = Number(findClaim(claims, ['companyId', 'company_id']) ?? privKey);
    const sub = typeof claims.sub === 'string' || typeof claims.sub === 'number' ? String(claims.sub) : '';
    const userId = Number(
      findClaim(claims, ['userId', 'user_id']) ?? (/^\d+$/.test(sub) ? sub : typeof data === 'number' ? data : undefined),
    );
    if (!companyId || !userId) throw new ProviderError('e-Faturam: firma veya kullanıcı kimliği alınamadı.');

    const exp = typeof claims.exp === 'number' ? claims.exp * 1000 : this.now() + 30 * 60_000;
    const session = { key, token, companyId, userId, exp };
    this.sessions.set(key, session);
    return session;
  }

  private sessionKey(creds: ProviderCredentials): string {
    const pw = createHash('sha256').update(creds.password).digest('hex');
    return `${creds.mode}:${creds.email.trim().toLowerCase()}:${pw}`;
  }

  async checkConnection(creds: ProviderCredentials): Promise<{ ok: true; mode: ProviderMode }> {
    this.assertCreds(creds);
    this.sessions.delete(this.sessionKey(creds));
    await this.login(creds);
    return { ok: true, mode: creds.mode };
  }

  async taxpayerAlias(creds: ProviderCredentials, taxId: string): Promise<TaxpayerInfo | null> {
    const id = digits(taxId);
    if (id.length < 10 || id.length > 11 || /^1{11}$/.test(id)) return null;
    const s = await this.login(creds);
    let data: Json;
    try {
      ({ data } = await this.request(creds, 'GET', `/api/invoice/taxpayers/${id}`, { token: s.token }));
    } catch (err) {
      if (err instanceof ProviderError && err.httpStatus === 404) return null;
      throw err;
    }
    const raw = Array.isArray(data)
      ? data
      : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).content)
        ? ((data as Record<string, unknown>).content as unknown[])
        : [];
    const list = (raw as Record<string, unknown>[]).filter(
      (t) => !t.deletedAt && (t.aliasType ?? 'INVOICE') === 'INVOICE' && typeof t.alias === 'string',
    );
    if (!list.length) return null;
    const pk = list.find((t) => typeof t.postBoxType === 'string' && /PK/i.test(t.postBoxType)) ?? list[0];
    return { alias: pk.alias as string, title: typeof pk.title === 'string' ? pk.title : undefined };
  }

  async issue(creds: ProviderCredentials, req: IssueRequest): Promise<IssueResult> {
    let s: Session;
    let tp: TaxpayerInfo | null;
    let kind: InvoiceKindCode;
    let payload: Record<string, unknown>;
    try {
      // Hazırlık: bu aşamadaki hatada belge entegratöre gönderilmemiştir.
      s = await this.login(creds);
      tp = await this.taxpayerAlias(creds, req.customer?.taxId ?? '');
      kind = tp ? 'efatura' : 'earsiv';
      payload = buildEfaturamPayload(req, s, { kind, alias: tp?.alias, creds });
    } catch (err) {
      if (err instanceof ProviderError) {
        err.phase = 'prepare';
        throw err;
      }
      throw new ProviderError((err as Error).message, undefined, 'prepare');
    }
    const path = kind === 'efatura' ? '/api/invoice/documents/outgoing-einvoice' : '/api/invoice/documents/earchive';
    const { data } = await this.request(creds, 'POST', path, { token: s.token, body: payload });
    const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    const str = (k: string) => (typeof d[k] === 'string' || typeof d[k] === 'number' ? String(d[k]) : '');
    return {
      kind,
      alias: tp?.alias ?? null,
      providerInvoiceId: str('invoiceId'),
      uuid: str('invoiceUuid') || str('uuid') || req.uuid,
      prefix: payload.prefix as string,
      status: str('status') || undefined,
      mode: creds.mode,
    };
  }

  async cancel(creds: ProviderCredentials, req: CancelRequest): Promise<{ cancelled: true }> {
    if (req.kind === 'efatura') {
      // e-Fatura cancellation needs the buyer's consent via the portal; never automatic (EFT-03).
      throw new ProviderError('e-Fatura iptali otomatik yapılmaz; portal üzerinden alıcı onayıyla yapılır', undefined, 'prepare');
    }
    let s: Session;
    try {
      s = await this.login(creds);
    } catch (err) {
      if (err instanceof ProviderError) {
        err.phase = 'prepare';
        throw err;
      }
      throw new ProviderError((err as Error).message, undefined, 'prepare');
    }
    // e-Arşiv cancel path is not verified against e-Faturam docs; verify in the EFT-01 stage trial.
    const path = '/api/invoice/documents/earchive/cancel';
    await this.request(creds, 'POST', path, {
      token: s.token,
      body: {
        companyId: s.companyId,
        documentUuid: req.uuid,
        ...(req.providerInvoiceId ? { invoiceId: req.providerInvoiceId } : {}),
        reason: req.reason,
      },
    });
    return { cancelled: true };
  }

  async permanentUrl(creds: ProviderCredentials, kind: InvoiceKindCode, uuid: string): Promise<string> {
    const s = await this.login(creds);
    const { data } = await this.request(creds, 'POST', '/api/invoice/documents/download/permanent-url', {
      token: s.token,
      accept: 'text/plain, application/problem+json',
      body: { documentType: kind === 'efatura' ? 'EINVOICE' : 'EARCHIVE', fileExtension: 'pdf', documentUuid: uuid, companyId: s.companyId },
    });
    const rec = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    const raw = typeof data === 'string' ? data : typeof rec.url === 'string' ? rec.url : typeof rec.downloadUrl === 'string' ? rec.downloadUrl : '';
    const url = raw.trim().replace(/^"|"$/g, '');
    if (!/^https:\/\//i.test(url)) throw new ProviderError('e-Faturam kalıcı fatura linki alınamadı.');
    return url;
  }
}
