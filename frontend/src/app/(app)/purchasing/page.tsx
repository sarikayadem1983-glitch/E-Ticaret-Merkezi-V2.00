'use client';

import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { NewOrderForm } from '@/components/purchasing/new-order-form';
import { OrderCard } from '@/components/purchasing/order-card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { usePurchaseOrders, usePurchasingAction, useSuppliers } from '@/hooks/purchasing';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { errorMessage } from '@/lib/api';

export default function PurchasingPage() {
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const [name, setName] = useState('');
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setName('');
  }
  const companies = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const suppliers = useSuppliers(companyId);
  const orders = usePurchaseOrders(companyId);
  const action = usePurchasingAction();
  const error = companies.error ?? suppliers.error ?? orders.error ?? action.error;

  return (
    <>
      <PageHeader
        title="Satın alma"
        description="Tedarikçiler, satın alma siparişleri ve mal kabul. Kabul edilen adet depo stokuna eklenir."
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}
      <div className="mb-6 max-w-sm space-y-1">
        <Label htmlFor="company">Firma</Label>
        <NativeSelect
          id="company"
          value={companyId}
          disabled={companyLocked}
          title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
          onChange={(e) => setCompanyId(e.target.value)}
        >
          <option value="">Firma seçin</option>
          {(companies.data?.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </NativeSelect>
      </div>

      {!companyId ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Devam etmek için firma seçin.
        </p>
      ) : (
        <div className="space-y-8">
          <section aria-labelledby="suppliers-title">
            <h2 id="suppliers-title" className="mb-3 text-lg font-semibold text-brand-navy">
              Tedarikçiler
            </h2>
            <form
              className="mb-3 flex max-w-md gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                action.mutate(
                  { path: 'suppliers', body: { companyId, name } },
                  { onSuccess: () => setName('') },
                );
              }}
            >
              <Input
                aria-label="Yeni tedarikçi adı"
                placeholder="Yeni tedarikçi adı"
                value={name}
                maxLength={200}
                onChange={(e) => setName(e.target.value)}
              />
              <Button type="submit" variant="outline" disabled={!name.trim() || action.isPending}>
                Ekle
              </Button>
            </form>
            <p className="text-sm text-muted-foreground">
              {suppliers.data?.length
                ? suppliers.data.map((s) => s.name).join(', ')
                : 'Henüz tedarikçi yok.'}
            </p>
          </section>

          <NewOrderForm key={companyId} companyId={companyId} suppliers={suppliers.data ?? []} />

          <section aria-labelledby="orders-title">
            <h2 id="orders-title" className="mb-3 text-lg font-semibold text-brand-navy">
              Siparişler
            </h2>
            {orders.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : orders.data?.length ? (
              <div className="space-y-4">
                {orders.data.map((o) => (
                  <OrderCard key={o.id} order={o} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Henüz satın alma siparişi yok.</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
