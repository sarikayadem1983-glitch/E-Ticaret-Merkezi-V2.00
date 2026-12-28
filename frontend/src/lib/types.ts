export interface Company {
  id: string;
  legalName: string;
  taxNumber: string;
  taxOffice: string;
  addressLine: string;
  district: string;
  city: string;
  postalCode: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  eInvoiceEnabled: boolean;
  eInvoiceAlias: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  data: T[];
  meta: { page: number; per_page: number; total: number };
}

export interface CompanySummary {
  total: number;
  active: number;
  inactive: number;
}

export interface SessionInfo {
  user: {
    id: string;
    tenantId: string;
    name: string;
    email: string;
    permissions: string[];
    tenant: { id: string; name: string; slug: string } | null;
    canManageUsers?: boolean;
    /** USR-19: whether the e-mail address has been confirmed. */
    emailVerified?: boolean;
  };
  selectedCompanyId: string | null;
}

export interface Membership {
  tenantId: string;
  name: string;
  slug: string;
  current: boolean;
}

// ---- catalog (CAT-04) ----

export type ProductStatus = 'draft' | 'active' | 'archived';

export interface VariantAttribute {
  attributeId: string;
  attributeName: string;
  valueId: string;
  value: string;
}

/** Amounts are decimal strings ("199.90"), never numbers. */
export interface VariantPrice {
  channel: string;
  amount: string;
  currency: string;
  netAmount: string | null;
  vatAmount: string | null;
  updatedAt: string;
}

export interface Variant {
  id: string;
  productId: string;
  sku: string;
  barcode: string | null;
  /** Volumetric shipping weight; null = not set. */
  desi?: string | null;
  attributes: VariantAttribute[];
  prices: VariantPrice[];
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  companyId: string;
  categoryId: string | null;
  brandId: string | null;
  name: string;
  /** Rule engine: reversible title suffix sent to Trendyol only via content push. */
  titleSuffix?: string | null;
  description: string | null;
  status: ProductStatus;
  vatRate: string | null;
  variants: Variant[];
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
}

export interface Brand {
  id: string;
  name: string;
}

export interface Attribute {
  id: string;
  name: string;
  values: { id: string; value: string; sortOrder: number }[];
}

export type CompanyRoleKey = 'operations' | 'accounting' | 'viewer';

/** A member's whole access: one tenant role or a list of company roles. */
export type MemberAccess =
  | { tenantRole: 'owner' | 'admin' }
  | {
      companyRoles: {
        companyId: string;
        companyName: string | null;
        roleKey: CompanyRoleKey;
      }[];
    };

export interface Member {
  userId: string;
  name: string;
  email: string;
  status: 'active' | 'inactive';
  access: MemberAccess;
}

export interface CreatedInvitation {
  id: string;
  status: 'pending';
  delivery: 'sent' | 'failed';
  replacesInactiveMembership: boolean;
}

/** A row of GET /invitations (USR-T13b panel). Tokens never reach the browser. */
export interface PendingInvitation {
  id: string;
  email: string;
  status: 'pending' | 'expired';
  tenantRole: 'admin' | null;
  companyRoles: { companyId: string; roleKey: CompanyRoleKey | null }[];
  expiresAt: string;
  lastSentAt: string | null;
  lastSendError: string | null;
}

export interface InvitationLookup {
  tenantName: string;
  inviterName: string;
  roleSummary: string;
  maskedEmail: string;
  accountExists: boolean;
  replacesInactiveMembership: boolean;
}

// ---- orders (ORD-02/03) ----

export type { OrderStatus } from './orders';

export interface Order {
  id: string;
  companyId: string;
  channel: string;
  channelAccountId: string | null;
  externalOrderNo: string | null;
  status: import('./orders').OrderStatus;
  currency: string;
  subtotal: string;
  discountTotal: string;
  channelDiscountTotal: string;
  shippingTotal: string;
  total: string;
  orderedAt: string;
  /** SHP-02: marketplace cargo data; null until the channel assigns it. */
  cargoProvider: string | null;
  trackingNo: string | null;
  trackingUrl: string | null;
  /** PH2: stored net profit and margin (percent); null until calculated. */
  netProfit: string | null;
  profitMargin: string | null;
  exceptionType:
    | 'SLA_CRITICAL'
    | 'LOSS_ORDER'
    | 'MISSING_ADDRESS'
    | 'STOCK_CONFLICT'
    | 'RULE_FLAG'
    | null;
  slaDeadline: string | null;
  /** Rule engine: local invoice hold; blocks issuing a sales invoice until released. */
  invoiceHoldAt: string | null;
  invoiceHoldNote: string | null;
  /** Rule engine: suggested Trendyol cargo provider code; null when none. */
  suggestedCarrier: string | null;
  suggestedCarrierNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  id: string;
  variantId: string | null;
  externalLineId: string | null;
  sku: string;
  barcode?: string | null;
  name: string;
  quantity: number;
  unitPrice: string;
  discount: string;
  vatRate: string | null;
  lineTotal: string;
}

export interface OrderHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  source: 'user' | 'channel' | 'system';
  changedBy: string | null;
  changedAt: string;
}

export interface OrderDetail extends Order {
  items: OrderItem[];
  statusHistory: OrderHistoryEntry[];
  /** Every line with a known variant already holds (or used) a stock reservation. */
  stockReserved?: boolean;
}

/** CRM-02: masked customer view; personal data only through an audited reveal. */
export interface Customer {
  id: string;
  companyId: string;
  channel: string;
  externalCustomerId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  district: string | null;
  anonymized: boolean;
  piiAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerAddress {
  fullName: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  postalCode: string | null;
  phone: string | null;
}

export interface CustomerPii {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  shipping: CustomerAddress | null;
  invoice: (CustomerAddress & {
    company: string | null;
    taxNumber: string | null;
    taxOffice: string | null;
  }) | null;
}

export interface RevealedCustomer extends Customer {
  pii: CustomerPii | null;
}
