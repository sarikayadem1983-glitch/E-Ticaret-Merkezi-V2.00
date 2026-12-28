'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Link2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { bff, errorMessage } from '@/lib/api';
import type { Company, Page } from '@/lib/types';
import { cn } from '@/lib/utils';

export interface AutoLinkResult {
  matched: number;
  linked: number;
  ambiguous: number;
  unmatched: number;
}

export interface MissingCostNoticeProps {
  missingCostItems: number;
  unlinkedItems?: number;
  companyId?: string;
  className?: string;
}

/**
 * Splits missing-cost warnings into unlinked order lines (with an auto-link action)
 * and linked lines that still have no purchase cost.
 */
export function MissingCostNotice({
  missingCostItems,
  unlinkedItems = 0,
  companyId = '',
  className,
}: MissingCostNoticeProps) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pickedCompanyId, setPickedCompanyId] = useState('');
  const [targetCompanyId, setTargetCompanyId] = useState('');
  const [preview, setPreview] = useState<AutoLinkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const unlinked = Math.max(0, unlinkedItems);
  const missingCostOnly = Math.max(0, missingCostItems - unlinked);

  const companies = useQuery({
    queryKey: ['companies', 'list', { page: '1', per_page: '100', status: 'active' }],
    queryFn: () => bff<Page<Company>>('companies?page=1&per_page=100&status=active'),
    enabled: open && !companyId,
  });

  const dryRun = useMutation({
    mutationFn: (cid: string) =>
      bff<{ data: AutoLinkResult }>('orders/items/auto-link', {
        method: 'POST',
        body: { company_id: cid, dry_run: true },
      }).then((r) => r.data),
    onSuccess: (data, cid) => {
      setTargetCompanyId(cid);
      setPreview(data);
      setError(null);
    },
    onError: (err) => {
      setError(errorMessage(err));
    },
  });

  const apply = useMutation({
    mutationFn: (cid: string) =>
      bff<{ data: AutoLinkResult }>('orders/items/auto-link', {
        method: 'POST',
        body: { company_id: cid, dry_run: false },
      }).then((r) => r.data),
    onSuccess: (data) => {
      toast.success(`${data.linked} kalem ürüne bağlandı.`);
      setOpen(false);
      setPreview(null);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['profit'] });
      void qc.invalidateQueries({ queryKey: ['finance'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      setError(errorMessage(err));
    },
  });

  if (unlinked === 0 && missingCostOnly === 0) return null;

  const startAutoLink = () => {
    setError(null);
    setPreview(null);
    setPickedCompanyId(companyId);
    setTargetCompanyId(companyId);
    setOpen(true);
    if (companyId) {
      dryRun.mutate(companyId);
    }
  };

  const close = () => {
    if (dryRun.isPending || apply.isPending) return;
    setOpen(false);
    setPreview(null);
    setError(null);
  };

  return (
    <>
      <div
        role="alert"
        className={cn(
          'rounded-lg border border-amber-200 bg-[var(--warn-amber-soft)] px-3 py-2.5 text-xs text-[var(--warn-amber-text)]',
          className,
        )}
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 space-y-1.5">
            {unlinked > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{unlinked}</strong> kalem ürüne bağlı değil
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 border-amber-300 bg-white px-2.5 text-xs text-amber-950 hover:bg-amber-50"
                  onClick={startAutoLink}
                >
                  <Link2 className="size-3.5" aria-hidden />
                  Ürünlere otomatik bağla
                </Button>
              </div>
            )}
            {missingCostOnly > 0 && (
              <p>
                <strong>{missingCostOnly}</strong> kalemin alış maliyeti yok;
                ürün detayından alış maliyetini girin.
              </p>
            )}
          </div>
        </div>
      </div>

      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ürünlere otomatik bağla</DialogTitle>
            <DialogDescription>
              Sipariş kalemleri SKU ve barkod üzerinden firmanın ürün
              varyantlarıyla eşleştirilir.
            </DialogDescription>
          </DialogHeader>

          {!companyId && !preview && (
            <div className="space-y-2">
              <Label htmlFor="auto-link-company">Firma</Label>
              <NativeSelect
                id="auto-link-company"
                value={pickedCompanyId}
                onChange={(e) => setPickedCompanyId(e.target.value)}
                disabled={dryRun.isPending}
              >
                <option value="">Firma seçin</option>
                {(companies.data?.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}

          {dryRun.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Eşleşmeler kontrol ediliyor…
            </p>
          )}

          {preview && (
            <p className="rounded-lg bg-muted px-3 py-2.5 text-sm font-medium">
              {preview.matched} kalem bağlanacak, {preview.ambiguous} belirsiz,{' '}
              {preview.unmatched} eşleşmedi
            </p>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={dryRun.isPending || apply.isPending}
              onClick={close}
            >
              Vazgeç
            </Button>
            {!preview ? (
              !companyId && (
                <Button
                  type="button"
                  variant="brand"
                  disabled={!pickedCompanyId || dryRun.isPending}
                  onClick={() => dryRun.mutate(pickedCompanyId)}
                >
                  Önizle
                </Button>
              )
            ) : (
              <Button
                type="button"
                variant="brand"
                disabled={apply.isPending || preview.matched === 0}
                onClick={() => apply.mutate(targetCompanyId)}
              >
                {apply.isPending ? 'Bağlanıyor…' : 'Onayla'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
