/** FKC-02: e-invoice screens. Values match the backend (e-invoice.dto.ts, issuance-state.ts). */

export const PROVIDERS = { 'trendyol-efaturam': 'Trendyol E-Faturam' } as const;
export type ProviderCode = keyof typeof PROVIDERS;

export type AccountMode = 'test' | 'live';
export type InvoiceStatus = 'draft' | 'sent' | 'cancelled';
export type IssueState = 'sending' | 'sent' | 'test' | 'failed' | 'unknown';
export type InvoiceProfile = 'EARSIVFATURA' | 'TICARIFATURA';

export interface EInvoiceAccount {
  id: string;
  companyId: string;
  provider: ProviderCode;
  mode: AccountMode;
  isActive: boolean;
  /** Masked by the backend; the password is never returned. */
  credentials: Record<string, string>;
  prefixEarsiv: string | null;
  prefixEfatura: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceLine {
  name: string;
  sku: string;
  quantity: string;
  unitPriceGross: string;
  vatRate: string;
  discountGross: string;
  unitPriceNet: string;
  lineNet: string;
  lineVat: string;
  lineGross: string;
}

export interface EInvoice {
  id: string;
  companyId: string;
  accountId: string;
  orderId: string;
  ettn: string;
  profile: InvoiceProfile;
  kind: string;
  status: InvoiceStatus;
  issueState: IssueState | null;
  issueAttempts: number;
  issueError: string | null;
  issueMode: AccountMode | null;
  providerInvoiceId: string | null;
  currency: string;
  totals: { net: string; vat: string; gross: string; discount: string };
  lines: InvoiceLine[];
  note: string | null;
  sentAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const PROFILE_LABEL: Record<InvoiceProfile, string> = {
  EARSIVFATURA: 'e-Arşiv',
  TICARIFATURA: 'e-Fatura (ticari)',
};

export const MODE_LABEL: Record<AccountMode, string> = { test: 'Test', live: 'Canlı' };

export type InvoiceTone = 'neutral' | 'progress' | 'success' | 'warning' | 'danger';

/** One label per invoice, combining status and the last send attempt. */
export function invoiceState(i: Pick<EInvoice, 'status' | 'issueState'>): {
  label: string;
  tone: InvoiceTone;
} {
  if (i.status === 'cancelled') return { label: 'İptal edildi', tone: 'neutral' };
  if (i.status === 'sent') return { label: 'Kesildi', tone: 'success' };
  switch (i.issueState) {
    case 'sending':
      return { label: 'Gönderiliyor', tone: 'progress' };
    case 'unknown':
      return { label: 'Sonuç belirsiz', tone: 'danger' };
    case 'failed':
      return { label: 'Gönderilemedi', tone: 'warning' };
    case 'test':
      return { label: 'Test gönderildi', tone: 'progress' };
    default:
      return { label: 'Taslak', tone: 'neutral' };
  }
}

/** Filter choices of the invoice list (maps to status/issue_state query params). */
export const INVOICE_FILTERS: Record<
  string,
  { label: string; status?: InvoiceStatus; issue_state?: IssueState }
> = {
  all: { label: 'Tüm faturalar' },
  draft: { label: 'Taslak', status: 'draft' },
  sent: { label: 'Kesilen', status: 'sent' },
  unknown: { label: 'Sonuç belirsiz', issue_state: 'unknown' },
  failed: { label: 'Gönderilemedi', issue_state: 'failed' },
  cancelled: { label: 'İptal edilen', status: 'cancelled' },
};

/** Same rules as the backend (beginIssue / cancelDraft / resolve); the backend checks again. */
export function invoiceActions(i: Pick<EInvoice, 'status' | 'issueState' | 'cancelledAt'>) {
  const open = i.status === 'draft' && !i.cancelledAt;
  return {
    issue: open && i.issueState !== 'sending' && i.issueState !== 'unknown',
    cancel: open && (i.issueState === null || i.issueState === 'failed' || i.issueState === 'test'),
    resolve: open && i.issueState === 'unknown',
  };
}

/** `YYYY-MM-DD` from a date input → ISO bounds for `from` (inclusive) and `to` (exclusive, next day). */
export function dayRange(from: string, to: string): { from?: string; to?: string } {
  const out: { from?: string; to?: string } = {};
  if (from) out.from = new Date(`${from}T00:00:00`).toISOString();
  if (to) {
    const d = new Date(`${to}T00:00:00`);
    d.setDate(d.getDate() + 1);
    out.to = d.toISOString();
  }
  return out;
}
