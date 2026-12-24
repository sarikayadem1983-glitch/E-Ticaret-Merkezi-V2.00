'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { bff, errorMessage } from '@/lib/api';

export interface BackfillResult {
  processed: number;
  updated: number;
  skipped: number;
  missingCost: number;
  failed: number;
  remaining: number;
}

/** One-line summary of a batch; tells the member whether to press again. */
export function backfillMessage(r: BackfillResult): string {
  if (r.processed === 0) return 'Net kârı hesaplanmamış sipariş yok.';
  const parts = [`${r.updated} siparişin net kârı hesaplandı`];
  if (r.skipped > 0) parts.push(`${r.skipped} sipariş kâra girmez`);
  if (r.missingCost > 0) {
    parts.push(`${r.missingCost} siparişte alış maliyeti eksik (maliyeti girip tekrar dene)`);
  }
  if (r.failed > 0) parts.push(`${r.failed} sipariş hesaplanamadı`);
  const left = r.remaining - r.missingCost;
  if (left > 0) parts.push(`${left} sipariş kaldı, tekrar bas`);
  return `${parts.join(', ')}.`;
}

export function EconomicsBackfillButton() {
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () =>
      bff<{ data: BackfillResult }>('profit/economics/backfill', {
        method: 'POST',
      }).then((r) => r.data),
    onSuccess: (r) => {
      toast.success(backfillMessage(r));
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={run.isPending}
      onClick={() => run.mutate()}
    >
      <Calculator className="size-4" aria-hidden />
      {run.isPending ? 'Hesaplanıyor…' : 'Net kârı hesapla'}
    </Button>
  );
}
