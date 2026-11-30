'use client';

import { ArrowLeft, Eye, EyeOff, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { OrderStatusBadge } from '@/components/orders/common';
import { PageHeader } from '@/components/page-header';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAnonymizeCustomer, useCustomer, useRevealCustomer } from '@/hooks/customers';
import { useOrders } from '@/hooks/orders';
import { useCompany, useSession } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import { customerTitle, formatAddress, hasPermission } from '@/lib/customers';
import { formatAmount } from '@/lib/money';
import { channelName, formatDateTime } from '@/lib/orders';
import type { CustomerPii } from '@/lib/types';

const ORDERS_PER_PAGE = 10;

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value || '—'}</dd>
    </div>
  );
}

export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const customer = useCustomer(id);
  const session = useSession();
  const reveal = useRevealCustomer(id);
  const anonymize = useAnonymizeCustomer(id);
  const company = useCompany(customer.data?.companyId ?? '');
  const [page, setPage] = useState(1);
  const orders = useOrders({
    page,
    perPage: ORDERS_PER_PAGE,
    search: '',
    status: 'all',
    companyId: '',
    channel: '',
    customerId: id,
  });
  // Revealed data lives only in this component's state; "Gizle" and leaving drop it.
  const [pii, setPii] = useState<CustomerPii | null>(null);
  const [confirm, setConfirm] = useState(false);
  const perms = session.data?.user.permissions ?? [];
  const canPii = hasPermission(perms, 'customers:pii');
  const canOrders = hasPermission(perms, 'orders:read');

  if (customer.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (customer.isError || !customer.data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(customer.error)}</AlertDescription>
      </Alert>
    );
  }
  const c = customer.data;
  const orderRows = orders.data?.data ?? [];
  const orderTotal = orders.data?.meta.total ?? 0;
  const orderPages = Math.max(1, Math.ceil(orderTotal / ORDERS_PER_PAGE));

  const doReveal = () =>
    reveal.mutate(undefined, {
      onSuccess: (r) => {
        if (!r.pii) toast.error('Kişisel veri okunamadı.');
        setPii(r.pii);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  const doAnonymize = () =>
    anonymize.mutate(undefined, {
      onSuccess: () => {
        setPii(null);
        setConfirm(false);
        toast.success('Müşteri anonimleştirildi');
      },
      onError: (e) => {
        setConfirm(false);
        toast.error(errorMessage(e));
      },
    });

  return (
    <div className="space-y-6">
      <Link
        href="/customers"
        className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Müşteriler
      </Link>
      <PageHeader
        title={customerTitle(c)}
        description={`${channelName(c.channel)} · Müşteri no ${c.externalCustomerId}${
          company.data ? ` · ${company.data.legalName}` : ''
        }`}
        actions={
          canPii &&
          !c.anonymized && (
            <div className="flex flex-wrap gap-2">
              {c.piiAvailable &&
                (pii ? (
                  <Button variant="outline" className="min-h-10" onClick={() => setPii(null)}>
                    <EyeOff className="size-4" aria-hidden />
                    Gizle
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="min-h-10"
                    disabled={reveal.isPending}
                    onClick={doReveal}
                  >
                    <Eye className="size-4" aria-hidden />
                    Kişisel veriyi göster
                  </Button>
                ))}
              <Button variant="destructive" className="min-h-10" onClick={() => setConfirm(true)}>
                <ShieldAlert className="size-4" aria-hidden />
                KVKK: anonimleştir
              </Button>
            </div>
          )
        }
      />

      {c.anonymized && (
        <Alert>
          <AlertDescription>
            Bu müşterinin kişisel verileri KVKK kapsamında silindi. Siparişleri kayıtlı kalır.
          </AlertDescription>
        </Alert>
      )}

      <section aria-label="Müşteri bilgileri" className="rounded-xl border bg-card p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium text-brand-navy">İletişim</h2>
          {pii && (
            <span className="text-xs text-muted-foreground">
              Bu görüntüleme kayıt altına alındı.
            </span>
          )}
        </div>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Ad soyad"
            value={pii ? [pii.firstName, pii.lastName].filter(Boolean).join(' ') : c.name}
          />
          <Field label="E-posta" value={pii ? pii.email : c.email} />
          <Field label="Telefon" value={pii ? (pii.phone ?? pii.shipping?.phone) : c.phone} />
          <Field label="Şehir" value={[c.district, c.city].filter(Boolean).join(' / ')} />
          <Field label="İlk görülme" value={formatDateTime(c.createdAt)} />
        </dl>
        {pii && (
          <dl className="mt-4 grid gap-4 border-t pt-4 text-sm sm:grid-cols-2">
            <Field
              label="Teslimat adresi"
              value={[pii.shipping?.fullName, formatAddress(pii.shipping)]
                .filter(Boolean)
                .join(' — ')}
            />
            <Field
              label="Fatura adresi"
              value={[
                pii.invoice?.company ?? pii.invoice?.fullName,
                formatAddress(pii.invoice),
                pii.invoice?.taxNumber
                  ? `VKN/TCKN ${pii.invoice.taxNumber}${pii.invoice.taxOffice ? ` (${pii.invoice.taxOffice})` : ''}`
                  : null,
              ]
                .filter(Boolean)
                .join(' — ')}
            />
          </dl>
        )}
      </section>

      {canOrders && (
      <section aria-label="Sipariş geçmişi" className="rounded-xl border bg-card shadow-xs">
        <h2 className="border-b p-4 font-medium text-brand-navy">Sipariş geçmişi</h2>
        {orders.isError ? (
          <Alert variant="destructive" className="m-4 w-auto">
            <AlertDescription>{errorMessage(orders.error)}</AlertDescription>
          </Alert>
        ) : orders.isLoading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : orderRows.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Bu müşteriye bağlı sipariş yok.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Tarih</TableHead>
                <TableHead>Sipariş</TableHead>
                <TableHead className="text-right">Tutar</TableHead>
                <TableHead>Durum</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orderRows.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="pl-4 whitespace-nowrap tabular-nums">
                    {formatDateTime(o.orderedAt)}
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link href={`/orders/${o.id}`} className="hover:underline">
                      {o.externalOrderNo ?? `#${o.id.slice(0, 8)}`}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(o.total, o.currency)}
                  </TableCell>
                  <TableCell>
                    <OrderStatusBadge status={o.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {orderTotal > ORDERS_PER_PAGE && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              {orderTotal} sipariş · Sayfa {page}/{orderPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="min-h-10"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Önceki
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-10"
                disabled={page >= orderPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Sonraki
              </Button>
            </div>
          </div>
        )}
      </section>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Müşteri anonimleştirilsin mi?</DialogTitle>
            <DialogDescription>
              Ad, iletişim ve adres bilgileri kalıcı olarak silinir; bu işlem geri alınamaz.
              Siparişler kayıtlı kalır.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Vazgeç
            </Button>
            <Button variant="destructive" disabled={anonymize.isPending} onClick={doAnonymize}>
              Anonimleştir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
