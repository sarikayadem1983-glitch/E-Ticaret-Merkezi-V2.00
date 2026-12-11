import { BadGatewayException } from '@nestjs/common';

export const SHIPMENT_STATUSES = [
  'created',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'returned',
  'unknown',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export interface ShipmentEvent {
  at: string | null;
  location: string | null;
  description: string;
}

export interface ShipmentTracking {
  carrier: string;
  trackingNo: string;
  status: ShipmentStatus;
  rawStatus: string;
  events: ShipmentEvent[];
}

type FetchFn = typeof globalThis.fetch;

export interface CarrierAdapter {
  readonly code: string;
  track(
    credentials: Readonly<Record<string, string>>,
    trackingNo: string,
  ): Promise<ShipmentTracking>;
}

const TRACKING_NO = /^[A-Za-z0-9-]{1,100}$/;

/** Maps carrier status text (Turkish or English) to the normalized status. Order matters. */
export function normalizeShipmentStatus(raw: unknown): ShipmentStatus {
  const text = (typeof raw === 'string' ? raw : '')
    .toLocaleLowerCase('tr-TR')
    .trim();
  if (text === '') return 'unknown';
  if (/iade|return/.test(text)) return 'returned';
  if (/teslim edildi|delivered/.test(text)) return 'delivered';
  if (/dağıtım|dagitim|out for delivery|kuryede/.test(text)) {
    return 'out_for_delivery';
  }
  if (/yolda|transfer|aktarma|in transit|şubeye|subeye/.test(text)) {
    return 'in_transit';
  }
  if (/hazırlan|olusturul|oluşturul|kabul|created|registered/.test(text)) {
    return 'created';
  }
  return 'unknown';
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

function parseEvents(raw: unknown): ShipmentEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).map((e) => {
    const row = (e ?? {}) as Record<string, unknown>;
    const at = text(row.date) || text(row.at);
    return {
      at: at !== '' && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
      location: text(row.location) || null,
      description: text(row.description) || text(row.status),
    };
  });
}

/** Shared HTTPS JSON client: base URL comes from server configuration only (never from users). */
abstract class JsonCarrierAdapter implements CarrierAdapter {
  abstract readonly code: string;
  protected abstract requiredFields: readonly string[];

  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {
    if (!/^https:\/\//i.test(baseUrl)) {
      throw new Error('Kargo API adresi https olmalıdır');
    }
  }

  async track(
    credentials: Readonly<Record<string, string>>,
    trackingNo: string,
  ): Promise<ShipmentTracking> {
    if (!TRACKING_NO.test(trackingNo)) {
      throw new BadGatewayException({
        code: 'INVALID_TRACKING_NO',
        message: 'Takip numarası geçersiz',
      });
    }
    for (const key of this.requiredFields) {
      if (!credentials[key]) {
        throw new BadGatewayException({
          code: 'CARRIER_CREDENTIALS_INCOMPLETE',
          message: 'Kargo firması kimlik bilgileri eksik',
        });
      }
    }

    const url = new URL('tracking', this.baseUrl.replace(/\/?$/, '/'));
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...credentials, trackingNo }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new BadGatewayException({
        code: 'CARRIER_UNAVAILABLE',
        message: 'Kargo firmasına şu an ulaşılamadı',
      });
    }
    if (res.status === 401 || res.status === 403) {
      throw new BadGatewayException({
        code: 'CARRIER_REJECTED_CREDENTIALS',
        message: 'Kargo firması kimlik bilgilerini reddetti',
      });
    }
    if (!res.ok) {
      throw new BadGatewayException({
        code: 'CARRIER_ERROR',
        message: `Kargo firması hata döndü (${res.status})`,
      });
    }

    const body = (await res.json()) as Record<string, unknown>;
    const rawStatus = text(body.status);
    return {
      carrier: this.code,
      trackingNo,
      status: normalizeShipmentStatus(rawStatus),
      rawStatus,
      events: parseEvents(body.events),
    };
  }
}

export class YurticiCarrierAdapter extends JsonCarrierAdapter {
  readonly code = 'yurtici-kargo';
  protected readonly requiredFields = ['username', 'password'] as const;
}

export class ArasCarrierAdapter extends JsonCarrierAdapter {
  readonly code = 'aras-kargo';
  protected readonly requiredFields = ['username', 'password', 'customerCode'] as const;
}
