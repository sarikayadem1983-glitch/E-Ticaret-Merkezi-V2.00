'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bff } from '@/lib/api';
import type { Customer, Page, RevealedCustomer } from '@/lib/types';

export const customerKeys = {
  customers: ['customers'] as const,
  list: (params: Record<string, string>) => ['customers', 'list', params] as const,
  one: (id: string) => ['customers', 'one', id] as const,
};

export interface CustomerListParams {
  page: number;
  perPage?: number;
  search: string;
  companyId: string;
}

export function useCustomers(p: CustomerListParams) {
  const params = new URLSearchParams({
    page: String(p.page),
    per_page: String(p.perPage ?? 20),
  });
  if (p.search) params.set('search', p.search);
  if (p.companyId) params.set('company_id', p.companyId);
  return useQuery({
    queryKey: customerKeys.list(Object.fromEntries(params)),
    queryFn: () => bff<Page<Customer>>(`customers?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: customerKeys.one(id),
    queryFn: () => bff<{ data: Customer }>(`customers/${id}`),
    select: (r) => r.data,
    retry: false,
  });
}

/**
 * Audited reveal (KVKK). A mutation, not a query: it runs only on an explicit
 * click and its result is never cached or refetched in the background.
 */
export function useRevealCustomer(id: string) {
  return useMutation({
    mutationFn: () =>
      bff<{ data: RevealedCustomer }>(`customers/${id}?reveal=true`).then((r) => r.data),
  });
}

export function useAnonymizeCustomer(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => bff<{ data: Customer }>(`customers/${id}/anonymize`, { method: 'POST' }),
    onSuccess: (res) => {
      qc.setQueryData(customerKeys.one(id), res);
      return qc.invalidateQueries({
        queryKey: [...customerKeys.customers, 'list'],
      });
    },
  });
}
