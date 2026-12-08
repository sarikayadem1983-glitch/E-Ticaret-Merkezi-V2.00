'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { bff } from '@/lib/api';
import {
  type AccountMode,
  dayRange,
  type EInvoice,
  type EInvoiceAccount,
  INVOICE_FILTERS,
  type InvoiceProfile,
  type ProviderCode,
} from '@/lib/e-invoice';
import type { Order, Page } from '@/lib/types';

export const eInvoiceKeys = {
  all: ['e-invoice'] as const,
  accounts: (companyId: string) => ['e-invoice', 'accounts', companyId] as const,
  list: (companyId: string, params: Record<string, string>) =>
    ['e-invoice', 'list', companyId, params] as const,
  pending: (companyId: string, params: Record<string, string>) =>
    ['e-invoice', 'pending', companyId, params] as const,
  one: (id: string) => ['e-invoice', 'one', id] as const,
};

// ---- integrator accounts ------------------------------------------------------------

export function useEInvoiceAccounts(companyId: string, enabled = true) {
  return useQuery({
    queryKey: eInvoiceKeys.accounts(companyId),
    queryFn: () => bff<{ data: EInvoiceAccount[] }>(`companies/${companyId}/e-invoice-accounts`),
    select: (r) => r.data,
    enabled: enabled && companyId !== '',
    retry: false,
  });
}

export interface AccountInput {
  provider?: ProviderCode;
  mode?: AccountMode;
  isActive?: boolean;
  email?: string;
  password?: string;
  prefixEarsiv?: string;
  prefixEfatura?: string;
}

export function useSaveEInvoiceAccount(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: AccountInput }) =>
      bff<{ data: EInvoiceAccount }>(
        id
          ? `companies/${companyId}/e-invoice-accounts/${id}`
          : `companies/${companyId}/e-invoice-accounts`,
        { method: id ? 'PATCH' : 'POST', body: input },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: eInvoiceKeys.accounts(companyId) }),
  });
}

export function useRemoveEInvoiceAccount(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bff<void>(`companies/${companyId}/e-invoice-accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: eInvoiceKeys.accounts(companyId) }),
  });
}

export function useTestEInvoiceAccount(companyId: string) {
  return useMutation({
    mutationFn: (id: string) =>
      bff<{ data: { ok: boolean; message?: string } }>(
        `companies/${companyId}/e-invoice-accounts/${id}/test-connection`,
        { method: 'POST' },
      ),
  });
}

// ---- invoices -----------------------------------------------------------------------

export interface InvoiceListParams {
  page: number;
  perPage?: number;
  filter: string;
  from: string;
  to: string;
}

export function useEInvoices(companyId: string, p: InvoiceListParams) {
  const params = new URLSearchParams({
    page: String(p.page),
    per_page: String(p.perPage ?? 20),
  });
  const f = INVOICE_FILTERS[p.filter];
  if (f?.status) params.set('status', f.status);
  if (f?.issue_state) params.set('issue_state', f.issue_state);
  const range = dayRange(p.from, p.to);
  if (range.from) params.set('from', range.from);
  if (range.to) params.set('to', range.to);
  return useQuery({
    queryKey: eInvoiceKeys.list(companyId, Object.fromEntries(params)),
    queryFn: () => bff<Page<EInvoice>>(`companies/${companyId}/e-invoices?${params}`),
    placeholderData: keepPreviousData,
    enabled: companyId !== '',
  });
}

export function usePendingOrders(
  companyId: string,
  p: { page: number; perPage?: number; search: string; channel: string },
) {
  const params = new URLSearchParams({
    page: String(p.page),
    per_page: String(p.perPage ?? 20),
  });
  if (p.search) params.set('search', p.search);
  if (p.channel) params.set('channel', p.channel);
  return useQuery({
    queryKey: eInvoiceKeys.pending(companyId, Object.fromEntries(params)),
    queryFn: () =>
      bff<Page<Order>>(`companies/${companyId}/e-invoices/pending-orders?${params}`),
    placeholderData: keepPreviousData,
    enabled: companyId !== '',
  });
}

export function useEInvoice(id: string) {
  return useQuery({
    queryKey: eInvoiceKeys.one(id),
    queryFn: () => bff<{ data: EInvoice }>(`e-invoices/${id}`),
    select: (r) => r.data,
    retry: false,
  });
}

export function useCreateDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { orderId: string; profile?: InvoiceProfile; note?: string }) =>
      bff<{ data: EInvoice }>('e-invoices', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: eInvoiceKeys.all }),
  });
}

/** issue / cancel-draft / resolve; the response replaces the cached invoice. */
export function useInvoiceAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      a:
        | { kind: 'issue' }
        | { kind: 'cancel-draft' }
        | { kind: 'resolve'; result: 'sent' | 'not_sent'; providerInvoiceNo?: string },
    ) =>
      bff<{ data: EInvoice }>(
        `e-invoices/${id}/${a.kind}`,
        a.kind === 'resolve'
          ? {
              method: 'POST',
              body: { result: a.result, providerInvoiceNo: a.providerInvoiceNo },
            }
          : { method: 'POST' },
      ),
    onSuccess: (res) => {
      qc.setQueryData(eInvoiceKeys.one(id), res);
      return qc.invalidateQueries({
        predicate: (q) => q.queryKey[0] === 'e-invoice' && q.queryKey[1] !== 'one',
      });
    },
    // A conflict means another request changed the invoice: show its real state.
    onError: () => qc.invalidateQueries({ queryKey: eInvoiceKeys.one(id) }),
  });
}
