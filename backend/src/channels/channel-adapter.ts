/**
 * Common contract for marketplace integrations (docs/ARCHITECTURE.md →
 * Entegrasyonlar). Each marketplace (Trendyol in Release A, INT-TY-01) is an
 * adapter. Adapters receive decrypted credentials only for the duration of a
 * call and must never log or return them.
 */

export interface CredentialField {
  /** Key in the stored credential object. */
  key: string;
  /** Turkish label for the UI. */
  label: string;
  /** Secret fields are write-only; other fields are shown masked as well. */
  secret: boolean;
  maxLength: number;
  pattern?: RegExp;
}

export interface ChannelDefinition {
  code: string;
  name: string;
  credentialFields: readonly CredentialField[];
}

export type ConnectionResult =
  | { ok: true }
  | {
      ok: false;
      code: 'INVALID_CREDENTIALS' | 'FORBIDDEN' | 'UNAVAILABLE' | 'UNKNOWN';
    };

/** A marketplace category as stored in `channel_categories`. */
export interface ChannelCategoryInput {
  externalId: string;
  parentExternalId: string | null;
  name: string;
  isLeaf: boolean;
}

export interface ChannelAttributeInput {
  externalId: string;
  name: string;
  required: boolean;
  variesByVariant: boolean;
  allowCustom: boolean;
  values: { externalId: string; name: string }[];
}

export interface ChannelAdapter {
  readonly definition: ChannelDefinition;
  /** Read-only check that the credentials are accepted by the marketplace. */
  testConnection(
    credentials: Readonly<Record<string, string>>,
  ): Promise<ConnectionResult>;
}

/** Marketplaces whose accounts can be stored. Adapters are added per channel. */
export const CHANNEL_DEFINITIONS: readonly ChannelDefinition[] = [
  {
    code: 'trendyol',
    name: 'Trendyol',
    credentialFields: [
      {
        key: 'supplierId',
        label: 'Satıcı ID',
        secret: false,
        maxLength: 20,
        pattern: /^\d{1,20}$/,
      },
      { key: 'apiKey', label: 'API Key', secret: true, maxLength: 200 },
      { key: 'apiSecret', label: 'API Secret', secret: true, maxLength: 200 },
    ],
  },
  {
    code: 'hepsiburada',
    name: 'Hepsiburada',
    credentialFields: [
      {
        key: 'merchantId',
        label: 'Mağaza ID',
        secret: true,
        maxLength: 36,
        pattern: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i,
      },
      {
        key: 'username',
        label: 'API kullanıcı adı',
        secret: true,
        maxLength: 200,
        pattern: /^[^:\r\n]+$/,
      },
      {
        key: 'password',
        label: 'API şifresi (servis anahtarı)',
        secret: true,
        maxLength: 256,
      },
      {
        key: 'userAgent',
        label: 'Entegratör User-Agent',
        secret: true,
        maxLength: 200,
        pattern: /^[ -~]+$/,
      },
    ],
  },
  {
    code: 'n11',
    name: 'n11',
    credentialFields: [
      {
        key: 'appKey',
        label: 'API anahtarı (appkey)',
        secret: true,
        maxLength: 200,
        pattern: /^[ -~]+$/,
      },
      {
        key: 'appSecret',
        label: 'API şifresi (appsecret)',
        secret: true,
        maxLength: 200,
        pattern: /^[ -~]+$/,
      },
    ],
  },
  {
    code: 'amazon',
    name: 'Amazon',
    credentialFields: [
      {
        key: 'lwaClientId',
        label: 'LWA Client ID',
        secret: true,
        maxLength: 200,
        pattern: /^[ -~]+$/,
      },
      {
        key: 'lwaClientSecret',
        label: 'LWA Client Secret',
        secret: true,
        maxLength: 256,
        pattern: /^[ -~]+$/,
      },
      {
        key: 'refreshToken',
        label: 'Refresh token',
        secret: true,
        maxLength: 1000,
        pattern: /^[ -~]+$/,
      },
      {
        key: 'sellerId',
        label: 'Satıcı ID (Seller ID)',
        secret: true,
        maxLength: 20,
        pattern: /^[A-Z0-9]{8,20}$/,
      },
      {
        key: 'marketplaceId',
        label: 'Marketplace ID',
        secret: true,
        maxLength: 20,
        pattern: /^[A-Z0-9]{8,20}$/,
      },
    ],
  },
];

export function channelDefinition(code: string): ChannelDefinition | undefined {
  return CHANNEL_DEFINITIONS.find((d) => d.code === code);
}

/**
 * SHP-03: contracted cargo carriers. Credentials are stored like marketplace
 * credentials (INT-01, envelope-encrypted), but carriers are not sales channels:
 * they never appear in channel mapping, prices or orders.channel.
 */
export const CARRIER_DEFINITIONS: readonly ChannelDefinition[] = [
  {
    code: 'yurtici-kargo',
    name: 'Yurtiçi Kargo',
    credentialFields: [
      {
        key: 'username',
        label: 'Kullanıcı adı',
        secret: false,
        maxLength: 100,
      },
      { key: 'password', label: 'Şifre', secret: true, maxLength: 200 },
    ],
  },
  {
    code: 'aras-kargo',
    name: 'Aras Kargo',
    credentialFields: [
      {
        key: 'username',
        label: 'Kullanıcı adı',
        secret: false,
        maxLength: 100,
      },
      { key: 'password', label: 'Şifre', secret: true, maxLength: 200 },
      {
        key: 'customerCode',
        label: 'Müşteri kodu',
        secret: false,
        maxLength: 30,
        pattern: /^[A-Za-z0-9-]{1,30}$/,
      },
    ],
  },
];

/** Everything a channel account can be created for: marketplaces and carriers. */
export const ACCOUNT_DEFINITIONS: readonly ChannelDefinition[] = [
  ...CHANNEL_DEFINITIONS,
  ...CARRIER_DEFINITIONS,
];

export function accountDefinition(code: string): ChannelDefinition | undefined {
  return ACCOUNT_DEFINITIONS.find((d) => d.code === code);
}

export function isCarrierCode(code: string): boolean {
  return CARRIER_DEFINITIONS.some((d) => d.code === code);
}
