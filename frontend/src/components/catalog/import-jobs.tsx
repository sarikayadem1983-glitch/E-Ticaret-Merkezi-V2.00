'use client';

import { Download, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { type ImportJob, useImportJobs, useRetryImportJob } from '@/hooks/imports';
import { downloadFile, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/orders';
import { IMPORT_JOB_STATUS_LABEL, importProgress } from '@/lib/product-import';

const TONE: Record<ImportJob['status'], 'secondary' | 'default' | 'destructive' | 'outline'> = {
  queued: 'outline',
  running: 'secondary',
  succeeded: 'default',
  failed: 'destructive',
};

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** IMP-02: recent queued imports of the company with progress, error report and resume. */
export function ImportJobsPanel({ companyId }: { companyId: string }) {
  const jobs = useImportJobs(companyId);
  const retry = useRetryImportJob(companyId);
  const [busy, setBusy] = useState<string | null>(null);

  const report = async (job: ImportJob) => {
    setBusy(job.id);
    try {
      const { blob, fileName } = await downloadFile(`imports/products/jobs/${job.id}/errors`);
      save(blob, fileName);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (!companyId) return null;
  return (
    <section aria-label="Kuyruktaki içe aktarmalar" className="rounded-xl border bg-card shadow-xs">
      <h2 className="border-b px-4 py-3 font-medium text-brand-navy">
        Büyük dosya içe aktarmaları
      </h2>
      {jobs.isError ? (
        <Alert variant="destructive" className="m-4 w-auto">
          <AlertDescription>{errorMessage(jobs.error)}</AlertDescription>
        </Alert>
      ) : jobs.isLoading ? (
        <div className="p-4">
          <Skeleton className="h-12 w-full" />
        </div>
      ) : (jobs.data ?? []).length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          Bu firma için kuyruğa alınmış içe aktarma yok.
        </p>
      ) : (
        <ul className="divide-y">
          {(jobs.data ?? []).map((j) => {
            const pct = importProgress(j);
            return (
              <li key={j.id} className="space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <Badge variant={TONE[j.status]}>{IMPORT_JOB_STATUS_LABEL[j.status]}</Badge>
                    <span className="text-muted-foreground tabular-nums">
                      {formatDateTime(j.queuedAt)}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-2">
                    {j.errorCount > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-10"
                        disabled={busy === j.id}
                        onClick={() => void report(j)}
                      >
                        <Download className="size-4" aria-hidden />
                        Hata raporu ({j.errorCount})
                      </Button>
                    )}
                    {j.status === 'failed' && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-10"
                        disabled={retry.isPending}
                        onClick={() =>
                          retry.mutate(j.id, {
                            onSuccess: () => toast.success('Kaldığı yerden devam ediyor'),
                            onError: (e) => toast.error(errorMessage(e)),
                          })
                        }
                      >
                        <RotateCcw className="size-4" aria-hidden />
                        Devam ettir
                      </Button>
                    )}
                  </span>
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-label="İlerleme"
                >
                  <div
                    className="h-full bg-brand-orange transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-muted-foreground tabular-nums">
                  {j.processed}/{j.total} ürün işlendi · {j.created} oluşturuldu
                  {j.skipped > 0 ? ` · ${j.skipped} zaten vardı` : ''}
                  {j.errorCount > 0 ? ` · ${j.errorCount} hata` : ''}
                </p>
                {j.errorMessage && <p className="text-destructive">{j.errorMessage}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
