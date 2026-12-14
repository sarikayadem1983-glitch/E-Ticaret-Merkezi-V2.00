import { BadGatewayException } from '@nestjs/common';

export const SETTLEMENT_CHANNELS = ['trendyol', 'hepsiburada'] as const;
export type SettlementChannel = (typeof SETTLEMENT_CHANNELS)[number];

export const SETTLEMENT_TRANSACTION_TYPES = [
  'sale',
  'return',
  'commission',
  'shipping',
  'deduction',
  'other',
] as const;
export type SettlementTransactionType =
  (typeof SETTLEMENT_TRANSACTION_TYPES)[number];

export interface NormalizedSettlementItem {
  externalSettlementId: string;
  externalOrderNo: string | null;
  transactionType: SettlementTransactionType;
  grossAmount: string;
  commissionAmount: string;
  deductionAmount: string;
  netAmount: string;
  currency: string;
  settledAt: Date;
}

export interface SettlementFetchWindow {
  startDate: Date;
  endDate: Date;
}

export interface SettlementFetcher {
  fetch(
    credentials: Record<string, unknown>,
    window: SettlementFetchWindow,
  ): Promise<NormalizedSettlementItem[]>;
}

type FetchFn = typeof globalThis.fetch;

function str(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

function toMoneyString(value: unknown): string {
  const num = typeof value === 'number' ? value : Number(value ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
}

function mapTransactionType(raw: unknown): SettlementTransactionType {
  const text = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (text.includes('sale') || text.includes('satış') || text.includes('satis')) {
    return 'sale';
  }
  if (text.includes('return') || text.includes('iade') || text.includes('cancel')) {
    return 'return';
  }
  if (text.includes('commission') || text.includes('komisyon')) {
    return 'commission';
  }
  if (text.includes('ship') || text.includes('kargo') || text.includes('delivery')) {
    return 'shipping';
  }
  if (text.includes('deduct') || text.includes('kesinti') || text.includes('penalty')) {
    return 'deduction';
  }
  return 'other';
}

export class TrendyolSettlementFetcher implements SettlementFetcher {
  constructor(
    private readonly baseUrl = 'https://apigw.trendyol.com',
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {}

  async fetch(
    credentials: Record<string, unknown>,
    window: SettlementFetchWindow,
  ): Promise<NormalizedSettlementItem[]> {
    const sellerId = str(credentials.sellerId);
    const apiKey = str(credentials.apiKey);
    const apiSecret = str(credentials.apiSecret);
    if (!sellerId || !apiKey || !apiSecret) {
      throw new BadGatewayException({
        code: 'CHANNEL_CREDENTIALS_INCOMPLETE',
        message: 'Trendyol finans API kimlik bilgileri eksik',
      });
    }

    const url = new URL(
      `/integration/finance/che/sellers/${encodeURIComponent(sellerId)}/settlements`,
      this.baseUrl,
    );
    url.searchParams.set('startDate', String(window.startDate.getTime()));
    url.searchParams.set('endDate', String(window.endDate.getTime()));
    url.searchParams.set('transactionType', 'Sale');

    const basic = Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64');
    const res = await this.fetchFn(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Basic ${basic}`,
        'User-Agent': `${sellerId} - SelfIntegration`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new BadGatewayException({
        code: 'TRENDYOL_FINANCE_ERROR',
        message: `Trendyol finans API hata döndü (${res.status})`,
      });
    }

    const payload = (await res.json()) as {
      content?: Array<Record<string, unknown>>;
    };
    const rows = Array.isArray(payload.content) ? payload.content : [];

    return rows.map((row) => {
      const gross = Number(row.credit ?? row.debt ?? 0);
      const commission = Number(row.commissionAmount ?? 0);
      const deduction = Number(row.deductionAmount ?? 0);
      const net =
        row.sellerRevenue !== undefined
          ? Number(row.sellerRevenue)
          : gross - commission - deduction;
      const settledMs = Number(row.transactionDate ?? window.endDate.getTime());

      return {
        externalSettlementId: str(row.id) || str(row.transactionId),
        externalOrderNo: str(row.orderNumber) || null,
        transactionType: mapTransactionType(row.transactionType),
        grossAmount: toMoneyString(gross),
        commissionAmount: toMoneyString(commission),
        deductionAmount: toMoneyString(deduction),
        netAmount: toMoneyString(net),
        currency: 'TRY',
        settledAt: new Date(
          Number.isFinite(settledMs) ? settledMs : window.endDate.getTime(),
        ),
      };
    });
  }
}

export class HepsiburadaSettlementFetcher implements SettlementFetcher {
  constructor(
    private readonly baseUrl = 'https://mpop.hepsiburada.com',
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {}

  async fetch(
    credentials: Record<string, unknown>,
    window: SettlementFetchWindow,
  ): Promise<NormalizedSettlementItem[]> {
    const merchantId = str(credentials.merchantId);
    const username = str(credentials.username) || str(credentials.apiKey);
    const password = str(credentials.password) || str(credentials.apiSecret);
    if (!merchantId || !username || !password) {
      throw new BadGatewayException({
        code: 'CHANNEL_CREDENTIALS_INCOMPLETE',
        message: 'Hepsiburada finans API kimlik bilgileri eksik',
      });
    }

    const url = new URL(
      `/api/transactions/merchantid/${encodeURIComponent(merchantId)}`,
      this.baseUrl,
    );
    url.searchParams.set('beginDate', window.startDate.toISOString());
    url.searchParams.set('endDate', window.endDate.toISOString());

    const basic = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
    const userAgent = str(credentials.userAgent);
    const res = await this.fetchFn(url.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Basic ${basic}`,
        Accept: 'application/json',
        ...(userAgent && { 'User-Agent': userAgent }),
      },
    });
    if (!res.ok) {
      throw new BadGatewayException({
        code: 'HEPSIBURADA_FINANCE_ERROR',
        message: `Hepsiburada finans API hata döndü (${res.status})`,
      });
    }

    const payload = (await res.json()) as
      | Array<Record<string, unknown>>
      | { data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.data)
        ? payload.data
        : [];

    return rows.map((row) => {
      const gross = Number(row.totalAmount ?? row.amount ?? 0);
      const commission = Number(row.commissionAmount ?? 0);
      const deduction = Number(row.deductionAmount ?? 0);
      const net =
        row.netAmount !== undefined
          ? Number(row.netAmount)
          : gross - commission - deduction;
      const settledDate =
        typeof row.transactionDate === 'string'
          ? new Date(row.transactionDate)
          : window.endDate;

      return {
        externalSettlementId: str(row.transactionId) || str(row.id),
        externalOrderNo: str(row.orderNumber) || null,
        transactionType: mapTransactionType(row.transactionType),
        grossAmount: toMoneyString(gross),
        commissionAmount: toMoneyString(commission),
        deductionAmount: toMoneyString(deduction),
        netAmount: toMoneyString(net),
        currency: 'TRY',
        settledAt: Number.isNaN(settledDate.getTime())
          ? window.endDate
          : settledDate,
      };
    });
  }
}
