'use client';

import { useQueries } from '@tanstack/react-query';
import { bff } from '@/lib/api';

/** PRF-02 single-variant forecast (products:write). Only the fields the product list shows. */
export interface VariantProfit {
  variantId: string;
  currency: string;
  salePrice: string | null;
  priceSource?: 'input' | 'channel' | 'list' | 'none';
  purchaseCost: string | null;
  missingCost: boolean;
  desi: string | null;
  result: { netProfit: string; marginPct: string };
}

/** True when a variant has no usable sale price for profit calculation. */
export function hasNoPrice(
  pr: Pick<VariantProfit, 'priceSource' | 'salePrice'>,
): boolean {
  return pr.priceSource === 'none' || pr.salePrice === null;
}

/**
 * Forecast of the first variant of each listed product on one channel. One request per
 * variant, so it runs only for the visible page and only when `enabled`.
 */
export function useVariantProfits(
  variantIds: string[],
  channel: string,
  enabled: boolean,
): Record<string, VariantProfit | undefined> {
  const results = useQueries({
    queries: variantIds.map((id) => ({
      queryKey: ['profit', 'variant', id, channel] as const,
      queryFn: () =>
        bff<{ data: VariantProfit }>(`profit/products/${id}?channel=${channel}`).then((r) => r.data),
      enabled,
      retry: false,
      staleTime: 60_000,
    })),
  });
  return Object.fromEntries(variantIds.map((id, i) => [id, results[i].data]));
}
