'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { bff } from '@/lib/api';
import type { OrderStatus } from '@/lib/orders';
import type { Order, OrderDetail, Page } from '@/lib/types';

export const orderKeys = {
  orders: ['orders'] as const,
  list: (params: Record<string, string>) => ['orders', 'list', params] as const,
  one: (id: string) => ['orders', 'one', id] as const,
};

export interface OrderListParams {
  page: number;
  perPage?: number;
  search: string;
  status: OrderStatus | 'all';
  companyId: string;
  channel: string;
  /** Order date range, YYYY-MM-DD, inclusive. */
  dateFrom?: string;
  dateTo?: string;
  /** CRM-02: one customer's order history. */
  customerId?: string;
}

export function useOrders(p: OrderListParams) {
  const params = new URLSearchParams({
    page: String(p.page),
    per_page: String(p.perPage ?? 20),
  });
  if (p.search) params.set('search', p.search);
  if (p.status !== 'all') params.set('status', p.status);
  if (p.companyId) params.set('company_id', p.companyId);
  if (p.channel) params.set('channel', p.channel);
  if (p.dateFrom) params.set('date_from', p.dateFrom);
  if (p.dateTo) params.set('date_to', p.dateTo);
  if (p.customerId) params.set('customer_id', p.customerId);
  return useQuery({
    queryKey: orderKeys.list(Object.fromEntries(params)),
    queryFn: () => bff<Page<Order>>(`orders?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: orderKeys.one(id),
    queryFn: () => bff<{ data: OrderDetail }>(`orders/${id}`),
    select: (r) => r.data,
    retry: false,
  });
}

export function useChangeOrderStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: OrderStatus) =>
      bff<{ data: OrderDetail }>(`orders/${id}/status`, {
        method: 'POST',
        body: { status },
      }),
    onSuccess: (res) => {
      qc.setQueryData(orderKeys.one(id), res);
      return qc.invalidateQueries({ queryKey: [...orderKeys.orders, 'list'] });
    },
  });
}

export interface CreateOrderInput {
  companyId: string;
  currency: string;
  discountTotal?: string;
  shippingTotal?: string;
  items: { variantId: string; quantity: number; unitPrice: string; discount?: string }[];
  /** ORD-04: caller of a phone order; stored encrypted. */
  customer?: Record<string, string>;
  reserveStock?: boolean;
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateOrderInput) =>
      bff<{ data: OrderDetail }>('orders', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: orderKeys.orders }),
  });
}

/** Reserves stock for every matched line in the default warehouse (INV-02). */
export function useReserveOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => bff<{ data: OrderDetail }>(`orders/${id}/reserve`, { method: 'POST', body: {} }),
    onSuccess: (res) => {
      qc.setQueryData(orderKeys.one(id), res);
      return qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}


export type ChannelStatusRequest =
  | { status: 'picking' }
  | { status: 'invoiced'; invoiceNumber: string }
  | { status: 'unsupplied'; reasonId: number };

/** INT-TY-03c: sends the package status to Trendyol (live write). The local status follows the next pull. */
export function useSendChannelStatus(id: string) {
  return useMutation({
    mutationFn: (body: ChannelStatusRequest) =>
      bff<{ data: { sent: string; localStatus: string } }>(`orders/${id}/channel-status`, {
        method: 'POST',
        body,
      }),
  });
}

/** Sends a cargo provider change to Trendyol (live write). New tracking arrives on the next pull. */
export function useChangeChannelCarrier(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (carrier: string) =>
      bff<{ data: { sent: string; localCarrier: string | null } }>(
        `orders/${id}/channel-carrier`,
        { method: 'POST', body: { carrier } },
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: orderKeys.orders }),
  });
}

/** Clears a rule-suggested cargo provider on the order (local only). */
export function useClearSuggestedCarrier(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      bff<{ data: { id: string; cleared: boolean } }>(
        `orders/${id}/clear-suggested-carrier`,
        { method: 'POST' },
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: orderKeys.orders }),
  });
}
