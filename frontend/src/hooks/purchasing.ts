'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bff } from '@/lib/api';

export interface Supplier {
  id: string;
  companyId: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
}

export interface PurchaseLine {
  id: string;
  variantId: string;
  sku: string | null;
  productName: string | null;
  quantity: number;
  receivedQuantity: number;
  unitCost: string | null;
}

export interface PurchaseOrder {
  id: string;
  number: number;
  status: 'ordered' | 'partially_received' | 'received' | 'cancelled';
  supplierName: string;
  expectedAt: string | null;
  createdAt: string;
  lines: PurchaseLine[];
}

const KEY = ['purchasing'] as const;

export function useSuppliers(companyId: string) {
  return useQuery({
    queryKey: [...KEY, 'suppliers', companyId],
    queryFn: () => bff<{ data: Supplier[] }>(`purchasing/suppliers?company_id=${companyId}`),
    select: (r) => r.data,
    enabled: !!companyId,
  });
}

export function usePurchaseOrders(companyId: string) {
  return useQuery({
    queryKey: [...KEY, 'orders', companyId],
    queryFn: () => bff<{ data: PurchaseOrder[] }>(`purchasing/orders?company_id=${companyId}`),
    select: (r) => r.data,
    enabled: !!companyId,
  });
}

/** Every write refreshes the purchasing lists and the stock screens. */
export function usePurchasingAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      bff(`purchasing/${path}`, { method: 'POST', body }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: KEY });
      client.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
