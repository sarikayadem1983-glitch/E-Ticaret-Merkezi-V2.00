'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bff } from '@/lib/api';
import type { ImportJobStatus } from '@/lib/product-import';

export interface ImportRowError {
  row: number;
  column: string | null;
  message: string;
}

export interface ImportJob {
  id: string;
  companyId: string;
  kind: string;
  status: ImportJobStatus;
  total: number;
  processed: number;
  created: number;
  skipped: number;
  errorCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface StartImportResult {
  report: { rows: number; products: number; variants: number; errors: ImportRowError[] };
  job: ImportJob | null;
}

const jobsKey = (companyId: string) => ['import-jobs', companyId] as const;
const active = (jobs: ImportJob[] | undefined) =>
  (jobs ?? []).some((j) => j.status === 'queued' || j.status === 'running');

/** IMP-02: recent imports of a company; polls while one is queued or running. */
export function useImportJobs(companyId: string) {
  return useQuery({
    queryKey: jobsKey(companyId),
    queryFn: () => bff<{ data: ImportJob[] }>(`imports/products/jobs?company_id=${companyId}`),
    select: (r) => r.data,
    enabled: companyId !== '',
    refetchInterval: (q) => (active(q.state.data?.data) ? 2000 : false),
  });
}

export function useStartImportJob(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (csv: string) =>
      bff<{ data: StartImportResult }>('imports/products/jobs', {
        method: 'POST',
        body: { companyId, csv },
      }).then((r) => r.data),
    onSuccess: (r) => {
      if (r.job) return qc.invalidateQueries({ queryKey: jobsKey(companyId) });
    },
  });
}

/** IMP-03: the server downloads the CSV from the address, checks and queues it. */
export function useStartUrlImportJob(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (url: string) =>
      bff<{ data: StartImportResult }>('imports/products/jobs/from-url', {
        method: 'POST',
        body: { companyId, url },
      }).then((r) => r.data),
    onSuccess: (r) => {
      if (r.job) return qc.invalidateQueries({ queryKey: jobsKey(companyId) });
    },
  });
}

export function useRetryImportJob(companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bff<{ data: ImportJob }>(`imports/products/jobs/${id}/retry`, { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: jobsKey(companyId) }),
  });
}
