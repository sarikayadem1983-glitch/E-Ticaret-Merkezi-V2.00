'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { bff, request } from '@/lib/api';
import { hardNavigate } from '@/lib/navigation';
import {
  answerTrendyolQuestion,
  CHANNEL_QUESTIONS_KEY,
  pullTrendyolQuestions,
} from '@/services/channel-questions';
import {
  CHANNEL_BUYBOX_KEY,
  pullTrendyolBuybox,
} from '@/services/channel-buybox';
import type { AccessValue } from '@/lib/access';
import type {
  HepsiburadaClaimFinalizedWith,
  HepsiburadaClaimRejectReason,
} from '@/lib/hepsiburada';
import type { N11ClaimRejectReasonId } from '@/lib/n11';
import type {
  ChannelAccount,
  ChannelDefinition,
  ConnectionTestResult,
  SyncJob,
  SyncStatus,
} from '@/lib/integrations';
import type {
  Company,
  CompanySummary,
  CreatedInvitation,
  Member,
  Membership,
  Page,
  PendingInvitation,
  SessionInfo,
} from '@/lib/types';

export const keys = {
  session: ['session'] as const,
  memberships: ['memberships'] as const,
  companies: ['companies'] as const,
  companyList: (params: Record<string, string | number>) =>
    ['companies', 'list', params] as const,
  company: (id: string) => ['companies', 'one', id] as const,
  summary: ['companies', 'summary'] as const,
  users: ['users'] as const,
  invitations: ['invitations'] as const,
};

export function useSession() {
  return useQuery({
    queryKey: keys.session,
    queryFn: () => request<{ data: SessionInfo }>('/api/session'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
}

export interface CompanyListParams {
  page: number;
  search: string;
  status: 'active' | 'inactive' | 'all';
  perPage?: number;
}

export function useCompanies(p: CompanyListParams) {
  const params = new URLSearchParams({
    page: String(p.page),
    per_page: String(p.perPage ?? 20),
    status: p.status,
  });
  if (p.search) params.set('search', p.search);
  return useQuery({
    queryKey: keys.companyList(Object.fromEntries(params)),
    queryFn: () => bff<Page<Company>>(`companies?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useCompany(id: string) {
  return useQuery({
    queryKey: keys.company(id),
    queryFn: () => bff<{ data: Company }>(`companies/${id}`),
    select: (r) => r.data,
    retry: false,
    enabled: id !== '',
  });
}

export function useCompanySummary() {
  return useQuery({
    queryKey: keys.summary,
    queryFn: () => bff<{ data: CompanySummary }>('companies/summary'),
    select: (r) => r.data,
  });
}

export type CompanyInput = Omit<
  Company,
  'id' | 'country' | 'isActive' | 'createdAt' | 'updatedAt'
>;

export function useSaveCompany(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<CompanyInput>) =>
      bff<{ data: Company }>(id ? `companies/${id}` : 'companies', {
        method: id ? 'PATCH' : 'POST',
        body: input,
      }),
    onSuccess: ({ data }) => {
      qc.setQueryData(keys.company(data.id), { data });
      return qc.invalidateQueries({ queryKey: keys.companies });
    },
  });
}

export function useSetCompanyActive(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (active: boolean) =>
      bff<{ data: Company }>(
        `companies/${id}/${active ? 'activate' : 'deactivate'}`,
        { method: 'POST' },
      ),
    onSuccess: ({ data }) => {
      qc.setQueryData(keys.company(data.id), { data });
      return qc.invalidateQueries({ queryKey: keys.companies });
    },
  });
}

/** Deactivates any company by id (the list page picks it at click time). */
export function useDeactivateCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bff<{ data: Company }>(`companies/${id}/deactivate`, { method: 'POST' }),
    onSuccess: ({ data }) => {
      qc.setQueryData(keys.company(data.id), { data });
      return qc.invalidateQueries({ queryKey: keys.companies });
    },
  });
}

export function useSelectCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (companyId: string | null) =>
      request('/api/session/company', { method: 'PUT', body: { companyId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.session }),
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: () => request('/api/auth/logout', { method: 'POST' }),
    onSettled: () => hardNavigate('/login'),
  });
}

export function useMemberships() {
  return useQuery({
    queryKey: keys.memberships,
    queryFn: () => bff<{ data: Membership[] }>('auth/memberships'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
}

/**
 * Moves the session to another store. A full page load follows, so no cached
 * data of the previous store stays in memory.
 */
export function useSwitchTenant() {
  return useMutation({
    mutationFn: (tenantId: string) =>
      request('/api/session/tenant', { method: 'POST', body: { tenantId } }),
    // '/' opens the host's home page (FKC-03).
    onSuccess: () => hardNavigate('/'),
  });
}

export interface PlanInfo {
  plan: string;
  name: string;
  limits: PlanCounts;
  usage: PlanCounts;
  /** FKC-01: subscribed products; FaturaKes carries its own plan. */
  products?: { pazarvision: boolean; faturakes: { plan: string; name: string } | null };
}
export interface PlanCounts {
  companies: number | null;
  channelAccounts: number | null;
  products: number | null;
  users: number | null;
}

/** SUB-01: the tenant's plan and usage. */
export function usePlan(enabled = true) {
  return useQuery({
    queryKey: ['plan'],
    queryFn: () => bff<{ data: PlanInfo }>('plan'),
    select: (r) => r.data,
    enabled,
  });
}

export function useUsers() {
  return useQuery({
    queryKey: keys.users,
    queryFn: () => bff<{ data: Member[] }>('users'),
    select: (r) => r.data,
  });
}

export function useUpdateAccess(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value: AccessValue) =>
      bff(`users/${userId}/access`, { method: 'PUT', body: value }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

/** USR-21. The backend ends both members' sessions, so the caller signs out after it. */
export function useTransferOwnership(userId: string) {
  return useMutation({
    mutationFn: (body: { password: string; code?: string }) =>
      bff(`users/${userId}/transfer-ownership`, { method: 'POST', body }),
  });
}

export function useSetUserActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, active }: { userId: string; active: boolean }) =>
      bff(`users/${userId}/${active ? 'activate' : 'deactivate'}`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

export function useCreateInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string } & AccessValue) =>
      bff<{ data: CreatedInvitation }>('invitations', {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.invitations }),
  });
}

/** USR-T13b: pending invitations (expired ones flagged) of the current store. */
export function useInvitations(enabled: boolean) {
  return useQuery({
    queryKey: keys.invitations,
    queryFn: () => bff<{ data: PendingInvitation[] }>('invitations'),
    select: (r) => r.data,
    enabled,
  });
}

export function useInvitationAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'resend' | 'revoke' }) =>
      bff<{ data: { id: string; delivery?: 'sent' | 'failed' } }>(
        `invitations/${id}/${action}`,
        { method: 'POST' },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.invitations }),
  });
}

// INT-03 integrations ---------------------------------------------------------

const integrationKeys = {
  definitions: ['channel-definitions'] as const,
  accounts: (companyId: string) => ['channel-accounts', companyId] as const,
  jobs: (companyId: string, accountId: string, status: string) =>
    ['sync-jobs', companyId, accountId, status] as const,
};

export function useChannelDefinitions() {
  return useQuery({
    queryKey: integrationKeys.definitions,
    queryFn: () => bff<{ data: ChannelDefinition[] }>('channel-definitions'),
    select: (r) => r.data,
    staleTime: 10 * 60_000,
  });
}

export function useChannelAccounts(companyId: string) {
  return useQuery({
    queryKey: integrationKeys.accounts(companyId),
    queryFn: () => bff<{ data: ChannelAccount[] }>(`companies/${companyId}/channel-accounts`),
    select: (r) => r.data,
    enabled: !!companyId,
  });
}

export interface ChannelAccountInput {
  channel?: string;
  name?: string;
  isActive?: boolean;
  credentials?: Record<string, string>;
}

export function useSaveChannelAccount(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: ChannelAccountInput }) =>
      bff<{ data: ChannelAccount }>(
        `companies/${companyId}/channel-accounts${id ? `/${id}` : ''}`,
        { method: id ? 'PATCH' : 'POST', body },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.accounts(companyId) }),
  });
}

export function useDeleteChannelAccount(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bff(`companies/${companyId}/channel-accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: integrationKeys.accounts(companyId) }),
  });
}

export function useTestConnection(companyId: string) {
  return useMutation({
    mutationFn: (id: string) =>
      bff<{ data: ConnectionTestResult }>(
        `companies/${companyId}/channel-accounts/${id}/test-connection`,
        { method: 'POST' },
      ).then((r) => r.data),
  });
}

export function useSyncJobs(companyId: string, accountId: string, status: SyncStatus | 'all') {
  return useQuery({
    queryKey: integrationKeys.jobs(companyId, accountId, status),
    queryFn: () =>
      bff<{ data: SyncJob[]; nextCursor: string | null }>(
        `companies/${companyId}/channel-accounts/${accountId}/sync-jobs?limit=20${
          status === 'all' ? '' : `&status=${status}`
        }`,
      ),
    refetchInterval: 15_000,
  });
}

/** INT-TY-01a: read-only Trendyol product pull + match. Returns the queued job. */
export function usePullTrendyolProducts(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/products-pull`,
        { method: 'POST' },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

/** INT-TY-01a: pull + match, then create draft products for unmatched Trendyol products. */
export function useImportTrendyolProducts(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (limit?: number) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/products-import`,
        limit === undefined ? { method: 'POST' } : { method: 'POST', body: { limit } },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

/** INT-TY-02a: reads Trendyol stock + sale price into linked local variants. */
export function usePullTrendyolStockPrice(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/stock-price-pull`,
        { method: 'POST' },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

/** INT-TY-03a/b: read-only Trendyol order or return (claim) pull of the last 3 days. */
export function usePullTrendyolOrders(
  companyId: string,
  accountId: string,
  what: 'orders' | 'claims',
) {
  const qc = useQueryClient();
  return useMutation({
    // `days` (1–14) applies to orders only; claims keep the backend default.
    mutationFn: (days?: number) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/${what}-pull`,
        what === 'orders' && days !== undefined
          ? { method: 'POST', body: { days } }
          : { method: 'POST' },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

/** Read-only Trendyol customer questions pull (1–60 days, default 30). */
export function usePullTrendyolQuestions(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days?: number) => pullTrendyolQuestions(companyId, accountId, days),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
        qc.invalidateQueries({ queryKey: CHANNEL_QUESTIONS_KEY }),
      ]),
  });
}

export interface AnswerTrendyolQuestionInput {
  companyId: string;
  accountId: string;
  questionId: string;
  text: string;
}

/** Live write: answers a WAITING Trendyol customer question; never retried. */
export function useAnswerTrendyolQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      companyId,
      accountId,
      questionId,
      text,
    }: AnswerTrendyolQuestionInput) =>
      answerTrendyolQuestion(companyId, accountId, questionId, text),
    retry: false,
    // Not awaited: the refetch removes the answered row (and its form), which would
    // drop the form's own success message.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: CHANNEL_QUESTIONS_KEY });
    },
  });
}

/** Read-only Trendyol Buybox pull for linked variants (no price writes). */
export function usePullTrendyolBuybox(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => pullTrendyolBuybox(companyId, accountId),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
        qc.invalidateQueries({ queryKey: CHANNEL_BUYBOX_KEY }),
      ]),
  });
}

/** INT-TY-02b: WRITES local stock + price of the given variants to Trendyol. */
export function usePushTrendyolStockPrice(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (variantIds: string[]) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/stock-price-push`,
        { method: 'POST', body: { variantIds } },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

/** INT-TY-01b-1: writes the products' name/description to approved Trendyol content. */
export function usePushTrendyolContent(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (productIds: string[]) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/content-push`,
        { method: 'POST', body: { productIds } },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

export function useRetrySyncJob(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) =>
      bff(`companies/${companyId}/channel-accounts/${accountId}/sync-jobs/${jobId}/retry`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

export interface WaitingClaimItem {
  claimId: string;
  claimItemId: string;
  orderNumber: string;
  orderLineId: string;
}

/** INT-TY-03c-2: Trendyol claim items waiting for the seller (live read, only on demand). */
export function useWaitingTrendyolClaims(companyId: string, accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['trendyol-claims-waiting', companyId, accountId],
    queryFn: () =>
      bff<{ data: WaitingClaimItem[]; meta: { days: number; truncated: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/claims/waiting?days=30`,
      ),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export type ClaimDecision =
  | { action: 'approve'; claimId: string; claimItemIds: string[] }
  | {
      action: 'reject';
      claimId: string;
      claimItemIds: string[];
      reasonId: number;
      description: string;
      /** Base64 attachments; required by reasons other than 451/1651. */
      files?: { name: string; data: string }[];
    };

/** INT-TY-03c-2: WRITES approve/reject of one Trendyol claim. */
export function useDecideTrendyolClaim(companyId: string, accountId: string) {
  return useMutation({
    mutationFn: ({ action, claimId, ...body }: ClaimDecision) =>
      bff<{ data: { claimId: string } }>(
        `companies/${companyId}/channel-accounts/${accountId}/trendyol/claims/${claimId}/${action}`,
        { method: 'POST', body },
      ),
  });
}

/** INT-HB-03a: read-only Hepsiburada order pull (1-14 days). */
export function usePullHepsiburadaOrders(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days: number) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/hepsiburada/orders-pull`,
        { method: 'POST', body: { days } },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

export interface WaitingHepsiburadaClaim {
  claimNumber: string;
  status: string | null;
  createdAt: string | null;
  orderNumber: string | null;
}

/** INT-HB-03c: Hepsiburada claims waiting for the seller (live read, only on demand). */
export function useWaitingHepsiburadaClaims(
  companyId: string,
  accountId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['hepsiburada-claims-waiting', companyId, accountId],
    queryFn: () =>
      bff<{ data: WaitingHepsiburadaClaim[]; meta: { truncated: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/hepsiburada/claims/waiting`,
      ),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export type HepsiburadaClaimDecision =
  | {
      action: 'accept';
      claimNumber: string;
      finalizedWith: HepsiburadaClaimFinalizedWith;
    }
  | {
      action: 'reject';
      claimNumber: string;
      reason: HepsiburadaClaimRejectReason;
      statement: string;
    };

/** INT-HB-03c: WRITES accept/reject of one Hepsiburada claim. */
export function useDecideHepsiburadaClaim(companyId: string, accountId: string) {
  return useMutation({
    mutationFn: ({ action, claimNumber, ...body }: HepsiburadaClaimDecision) =>
      bff<{ data: { claimNumber: string; accepted?: true; rejected?: true } }>(
        `companies/${companyId}/channel-accounts/${accountId}/hepsiburada/claims/${claimNumber}/${action}`,
        { method: 'POST', body },
      ),
  });
}

/** INT-N11-03a: read-only n11 order pull (1-14 days). */
export function usePullN11Orders(companyId: string, accountId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days: number) =>
      bff<{ data: { syncJobId: string; duplicate: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/n11/orders-pull`,
        { method: 'POST', body: { days } },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sync-jobs', companyId, accountId] }),
  });
}

export interface WaitingN11Claim {
  claimId: string;
  status: string | null;
  requestedAt: string | null;
  orderNumber: string | null;
  productName: string | null;
  quantity: number | null;
  reason: string | null;
}

/** INT-N11-03c: n11 claims waiting for the seller (live read, only on demand). */
export function useWaitingN11Claims(
  companyId: string,
  accountId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['n11-claims-waiting', companyId, accountId],
    queryFn: () =>
      bff<{ data: WaitingN11Claim[]; meta: { truncated: boolean } }>(
        `companies/${companyId}/channel-accounts/${accountId}/n11/claims/waiting`,
      ),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export type N11ClaimDecision =
  | {
      action: 'approve';
      claimId: string;
    }
  | {
      action: 'reject';
      claimId: string;
      reasonId: N11ClaimRejectReasonId;
      note: string;
    };

/** INT-N11-03c: WRITES approve/reject of one n11 claim. */
export function useDecideN11Claim(companyId: string, accountId: string) {
  return useMutation({
    mutationFn: (
      decision: N11ClaimDecision,
    ): Promise<{ data: { claimId: string; approved?: true; rejected?: true } }> =>
      decision.action === 'approve'
        ? bff<{ data: { claimId: string; approved: true } }>(
            `companies/${companyId}/channel-accounts/${accountId}/n11/claims/${decision.claimId}/approve`,
            { method: 'POST' },
          )
        : bff<{ data: { claimId: string; rejected: true } }>(
            `companies/${companyId}/channel-accounts/${accountId}/n11/claims/${decision.claimId}/reject`,
            {
              method: 'POST',
              body: { reasonId: decision.reasonId, note: decision.note },
            },
          ),
  });
}

// SUB-02 / SUB-03 billing & hosted checkout (iyzico) --------------------------

export interface SubscriptionSummary {
  planCode: 'free' | 'starter' | 'pro' | 'business';
  status: 'trialing' | 'active' | 'past_due' | 'cancelled';
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  failedPaymentCount: number;
  lastPaymentError: string | null;
  nextRetryAt: string | null;
}

export interface BillingCheckoutSessionRow {
  id: string;
  provider: string;
  planCode: string;
  amountKurus: number;
  currency: string;
  status: string;
  providerPaymentId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface BillingSubscriptionData {
  provider: 'none' | 'mock' | 'iyzico';
  subscription: SubscriptionSummary | null;
  recentSessions: BillingCheckoutSessionRow[];
}

export interface CreateCheckoutPayload {
  planCode: 'starter' | 'pro' | 'business';
  idempotencyKey: string;
  returnUrl: string;
}

export interface CreatedCheckoutResult {
  id: string;
  sessionId: string;
  provider: 'none' | 'mock' | 'iyzico';
  planCode: string;
  amountKurus: number;
  currency: string;
  status: string;
  redirectUrl: string;
  duplicate?: boolean;
}

export function useSubscription(enabled: boolean) {
  return useQuery({
    queryKey: ['billing', 'subscription'] as const,
    queryFn: () => bff<{ data: BillingSubscriptionData }>('billing/subscription'),
    select: (r) => r.data,
    enabled,
    staleTime: 30_000,
  });
}

export function useCreateCheckout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateCheckoutPayload) =>
      bff<{ data: CreatedCheckoutResult }>('billing/checkout', {
        method: 'POST',
        body: payload,
      }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['billing', 'subscription'] }),
  });
}

export type CancelSubscriptionResult = Pick<
  SubscriptionSummary,
  'planCode' | 'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd'
>;

export function useCancelSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      bff<{ data: CancelSubscriptionResult }>('billing/subscription/cancel', {
        method: 'POST',
      }).then((r) => r.data),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['billing', 'subscription'] }),
        qc.invalidateQueries({ queryKey: ['plan'] }),
      ]),
  });
}
