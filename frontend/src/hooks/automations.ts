'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bff } from '@/lib/api';

export interface AutomationRule {
  id: string;
  sourceRuleId?: string | null;
  name: string;
  channel: string;
  stockOperator: 'lte' | 'gte';
  stockThreshold: number;
  stockBasis?: 'sellable' | 'atp';
  percent: string;
  isActive: boolean;
}

export interface AutomationSuggestion {
  id: string;
  ruleName: string;
  sku: string | null;
  productName: string | null;
  channel: string;
  listAmount: string;
  currentAmount: string | null;
  proposedAmount: string;
  currency: string;
  stockAvailable: number;
}

export interface EvaluationResult {
  created: number;
  skipped: {
    noListPrice: number;
    noStock: number;
    notMatched: number;
    unchanged: number;
    guard: number;
    currency: number;
    duplicate?: number;
    notRaise?: number;
  };
}

const KEY = ['automations'] as const;

export function useAutomationRules(companyId: string) {
  return useQuery({
    queryKey: [...KEY, 'rules', companyId],
    queryFn: () => bff<{ data: AutomationRule[] }>(`automations/rules?company_id=${companyId}`),
    select: (r) => r.data,
    enabled: !!companyId,
  });
}

export function useAutomationSuggestions(companyId: string) {
  return useQuery({
    queryKey: [...KEY, 'suggestions', companyId],
    queryFn: () =>
      bff<{ data: AutomationSuggestion[] }>(
        `automations/suggestions?company_id=${companyId}&status=pending`,
      ),
    select: (r) => r.data,
    enabled: !!companyId,
  });
}

/**
 * Every write refreshes the lists and the product screens, also after an error:
 * a refused (stale) suggestion must disappear.
 */
export function useAutomationAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = 'POST', body }: { path: string; method?: 'POST' | 'PATCH'; body?: unknown }) =>
      bff<{ data: unknown }>(`automations/${path}`, { method, body }),
    onSettled: () => {
      client.invalidateQueries({ queryKey: KEY });
      client.invalidateQueries({ queryKey: ['products'] });
    },
  });
}
