'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { FormField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useCompanies, useDeactivateCompany } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';

/**
 * "Firmayı sil": the company is deactivated, not erased. Orders, invoices and
 * stock history stay (legal retention) and the company can be reopened from
 * its page. Mounted only while open.
 */
export function CompanyDeleteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const companies = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const deactivate = useDeactivateCompany();
  const [id, setId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const chosen = companies.data?.data.find((c) => c.id === id);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!chosen) {
      setError('Silinecek firmayı seçin.');
      return;
    }
    setError(null);
    deactivate.mutate(chosen.id, {
      onSuccess: () => {
        toast.success(`${chosen.legalName} silindi (pasife alındı).`);
        onOpenChange(false);
      },
      onError: (err) => setError(errorMessage(err)),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Firmayı sil</DialogTitle>
            <DialogDescription>
              Firma listelerden kalkar. Siparişleri, faturaları ve stok kayıtları korunur; istediğinizde
              firma sayfasından yeniden açabilirsiniz.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <FormField id="delete-company" label="Firma" required>
            <NativeSelect id="delete-company" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Seçin</option>
              {(companies.data?.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Vazgeç
            </Button>
            <Button type="submit" variant="destructive" disabled={!chosen || deactivate.isPending}>
              Firmayı sil
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
