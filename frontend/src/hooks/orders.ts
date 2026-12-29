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

/** Yan menü rozeti: "Yeni" durumundaki sipariş sayısı. */
export function useNewOrderCount(enabled: boolean) {
  return useQuery({
    queryKey: [...orderKeys.orders, 'list', 'new-count'],
    queryFn: () => bff<Page<Order>>('orders?page=1&per_page=1&status=created'),
    select: (r) => r.meta.total,
    enabled,
    retry: false,
    refetchInterval: 60_000,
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

export interface HepsiburadaPackageRequest {
  parcelQuantity?: number;
  deci?: number;
}

export interface HepsiburadaCarriersData {
  packaged: boolean;
  carriers: { code: string; name: string }[];
}

export interface HepsiburadaShipRequest {
  trackingNumber: string;
  trackingUrl?: string;
}

export interface HepsiburadaCancelRequest {
  itemId: string;
  reasonId: number;
}

/** INT-HB-03b: packages a Hepsiburada order (live write). */
export function useHepsiburadaPackage(id: string) {
  return useMutation({
    mutationFn: (body: HepsiburadaPackageRequest) =>
      bff<{ data: { packageNumber: string; barcode: string | null } }>(
        `orders/${id}/hepsiburada/package`,
        { method: 'POST', body },
      ),
  });
}

/** INT-HB-03b: unpacks a Hepsiburada order package (live write). */
export function useHepsiburadaUnpack(id: string) {
  return useMutation({
    mutationFn: () =>
      bff<{ data: { packageNumber: string } }>(`orders/${id}/hepsiburada/unpack`, {
        method: 'POST',
      }),
  });
}

/** INT-HB-03b: reads available Hepsiburada carriers on demand only. */
export function useHepsiburadaCarriers(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['orders', 'hepsiburada-carriers', id] as const,
    queryFn: () => bff<{ data: HepsiburadaCarriersData }>(`orders/${id}/hepsiburada/carriers`),
    select: (r) => r.data,
    enabled,
    retry: false,
    staleTime: 0,
  });
}

/** INT-HB-03b: changes the Hepsiburada cargo provider (live write). */
export function useHepsiburadaChangeCarrier(id: string) {
  return useMutation({
    mutationFn: (carrier: string) =>
      bff<{ data: { sent: string } }>(`orders/${id}/hepsiburada/carrier`, {
        method: 'POST',
        body: { carrier },
      }),
  });
}

/** INT-HB-03b: marks a seller-shipped Hepsiburada order as shipped (live write). */
export function useHepsiburadaShip(id: string) {
  return useMutation({
    mutationFn: (body: HepsiburadaShipRequest) =>
      bff<{ data: { packageNumber: string } }>(`orders/${id}/hepsiburada/ship`, {
        method: 'POST',
        body,
      }),
  });
}

/** INT-HB-03b: marks a seller-shipped Hepsiburada order as delivered (live write). */
export function useHepsiburadaDeliver(id: string) {
  return useMutation({
    mutationFn: () =>
      bff<{ data: { packageNumber: string } }>(`orders/${id}/hepsiburada/deliver`, {
        method: 'POST',
      }),
  });
}

/** INT-HB-03b: cancels a single Hepsiburada order line item (live write). */
export function useHepsiburadaCancelItem(id: string) {
  return useMutation({
    mutationFn: (body: HepsiburadaCancelRequest) =>
      bff<{ data: { itemId: string } }>(`orders/${id}/hepsiburada/cancel`, {
        method: 'POST',
        body,
      }),
  });
}

export interface N11ApproveData {
  approved: number;
  refused: number;
}

export interface N11CargoData {
  status: string | null;
  carrier: string | null;
  campaignCode: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shipBy: string | null;
}

export interface N11CancelRequest {
  itemId: string;
  quantity: number;
  reasonId: number;
}

/** INT-N11-03b: approves Created lines of an n11 order (live write). */
export function useN11Approve(orderId: string) {
  return useMutation({
    mutationFn: () =>
      bff<{ data: N11ApproveData }>(`orders/${orderId}/n11/approve`, {
        method: 'POST',
      }),
  });
}

/** INT-N11-03b: reads live n11 cargo and campaign code on demand only. */
export function useN11Cargo(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['orders', 'n11-cargo', orderId] as const,
    queryFn: () => bff<{ data: N11CargoData }>(`orders/${orderId}/n11/cargo`),
    select: (r) => r.data,
    enabled,
    retry: false,
    staleTime: 0,
  });
}

/** INT-N11-03b: cancels quantity of a single n11 order line item (live write). */
export function useN11CancelItem(orderId: string) {
  return useMutation({
    mutationFn: (body: N11CancelRequest) =>
      bff<{ data: { itemId: string; quantity: number } }>(
        `orders/${orderId}/n11/cancel`,
        {
          method: 'POST',
          body,
        },
      ),
  });
}

/** Links an unlinked order line item to a local product variant. */
export function useLinkOrderItem(orderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, variantId }: { itemId: string; variantId: string }) =>
      bff<{ data: unknown }>(`orders/${orderId}/items/${itemId}/link`, {
        method: 'POST',
        body: { variantId },
      }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: orderKeys.one(orderId) }),
        qc.invalidateQueries({ queryKey: [...orderKeys.orders, 'list'] }),
        qc.invalidateQueries({ queryKey: ['profit'] }),
        qc.invalidateQueries({ queryKey: ['finance'] }),
      ]),
  });
}
