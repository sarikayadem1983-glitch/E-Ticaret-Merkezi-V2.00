'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bff } from '@/lib/api';
import type { OrderReturn, ReturnReason, ReturnStatus } from '@/lib/returns';
import type { Page } from '@/lib/types';
import { orderKeys } from './orders';

export const returnKeys = {
  all: ['returns'] as const,
  forOrder: (orderId: string) => ['returns', 'order', orderId] as const,
  list: (params: Record<string, string>) => ['returns', 'list', params] as const,
};

export function useOrderReturns(orderId: string, enabled = true) {
  return useQuery({
    queryKey: returnKeys.forOrder(orderId),
    queryFn: () => bff<{ data: OrderReturn[] }>(`orders/${orderId}/returns`),
    select: (r) => r.data,
    enabled,
  });
}

export function useReturns(p: { page: number; status: ReturnStatus | 'all' }) {
  const params = new URLSearchParams({ page: String(p.page), per_page: '20' });
  if (p.status !== 'all') params.set('status', p.status);
  return useQuery({
    queryKey: returnKeys.list(Object.fromEntries(params)),
    queryFn: () => bff<Page<OrderReturn>>(`returns?${params}`),
  });
}

export interface CreateReturnInput {
  reason: ReturnReason;
  note?: string;
  items: { orderItemId: string; quantity: number }[];
}

/** After any change: the order's returns, the return lists and the order (status may close). */
function useRefresh(orderId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: returnKeys.all }),
      qc.invalidateQueries({ queryKey: orderKeys.one(orderId) }),
      qc.invalidateQueries({ queryKey: [...orderKeys.orders, 'list'] }),
    ]);
}

export function useCreateReturn(orderId: string) {
  const refresh = useRefresh(orderId);
  return useMutation({
    mutationFn: (input: CreateReturnInput) =>
      bff<{ data: OrderReturn }>(`orders/${orderId}/returns`, { method: 'POST', body: input }),
    onSuccess: refresh,
  });
}

export type ReturnDecision =
  | { id: string; action: 'approve'; restock: boolean; note?: string }
  | { id: string; action: 'reject'; note?: string };

export function useDecideReturn(orderId: string) {
  const refresh = useRefresh(orderId);
  return useMutation({
    mutationFn: ({ id, action, ...body }: ReturnDecision) =>
      bff<{ data: OrderReturn }>(`returns/${id}/${action}`, { method: 'POST', body }),
    onSuccess: refresh,
  });
}
