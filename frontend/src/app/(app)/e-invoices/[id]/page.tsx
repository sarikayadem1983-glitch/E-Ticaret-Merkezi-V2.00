'use client';

import { ArrowLeft, Ban, CircleHelp, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { InvoiceStateBadge } from '@/components/e-invoice/common';
import { FormField } from '@/components/form-field';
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
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useEInvoice, useInvoiceAction } from '@/hooks/e-invoice';
import { ApiError, errorMessage } from '@/lib/api';
import { invoiceActions, MODE_LABEL, PROFILE_LABEL } from '@/lib/e-invoice';
import { formatAmount } from '@/lib/money';
import { formatDateTime } from '@/lib/orders';

type Confirm = 'issue' | 'cancel' | 'resolve' | null;

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{value ?? '—'}</dd>
    </div>
  );
}

export default function EInvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const invoice = useEInvoice(id);
  const action = useInvoiceAction(id);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [invoiceNo, setInvoiceNo] = useState('');

  if (invoice.isError) {
    const missing = invoice.error instanceof ApiError && invoice.error.status === 404;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {missing ? 'Fatura bulunamadı.' : errorMessage(invoice.error)}
        </AlertDescription>
      </Alert>
    );
  }
  if (!invoice.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const i = invoice.data;
  const can = invoiceActions(i);
  const close = () => {
    setConfirm(null);
    setInvoiceNo('');
  };
  const run = (a: Parameters<typeof action.mutate>[0], ok: string) =>
    action.mutate(a, {
      onSuccess: (res) => {
        close();
        const s = res.data;
        if (a.kind === 'issue' && s.issueState === 'unknown') {
          toast.warning('Gönderim sonucu belirsiz. Portalı kontrol edip sonucu işaretleyin.');
        } else if (a.kind === 'issue' && s.issueState === 'failed') {
          toast.error(s.issueError ?? 'Fatura gönderilemedi');
        } else {
          toast.success(ok);
        }
      },
      onError: (e) => {
        close();
        toast.error(errorMessage(e));
      },
    });

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
        <Link href={`/e-invoices?company=${i.companyId}&tab=invoices`}>
          <ArrowLeft className="size-4" aria-hidden />
          Faturalar
        </Link>
      </Button>
      <PageHeader
        title={i.providerInvoiceId ?? 'Fatura taslağı'}
        description={`${PROFILE_LABEL[i.profile] ?? i.profile} · ${formatDateTime(i.createdAt)}`}
        actions={
          <>
            {can.cancel && (
              <Button variant="outline" onClick={() => setConfirm('cancel')}>
                <Ban className="size-4" aria-hidden />
                Taslağı iptal et
              </Button>
            )}
            {can.resolve && (
              <Button variant="brand" onClick={() => setConfirm('resolve')}>
                <CircleHelp className="size-4" aria-hidden />
                Sonucu işaretle
              </Button>
            )}
            {can.issue && (
              <Button variant="brand" onClick={() => setConfirm('issue')}>
                <Send className="size-4" aria-hidden />
                {i.issueState === 'failed' ? 'Yeniden gönder' : 'Faturayı kes'}
              </Button>
            )}
          </>
        }
      />

      {i.issueState === 'unknown' && i.status === 'draft' && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>
            Önceki gönderimin sonucu belirsiz. Çift fatura oluşmaması için entegratör portalında bu
            siparişin faturasını kontrol edin, sonra “Sonucu işaretle” ile bildirin.
          </AlertDescription>
        </Alert>
      )}
      {i.issueState === 'failed' && i.status === 'draft' && i.issueError && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>Gönderilemedi: {i.issueError}</AlertDescription>
        </Alert>
      )}
      {i.issueState === 'sending' && (
        <Alert className="mb-4">
          <AlertDescription>Fatura gönderiliyor. Sayfayı birazdan yenileyin.</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border bg-card p-4 shadow-xs lg:col-span-2">
          <h2 className="mb-3 font-semibold text-brand-navy">Kalemler</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ürün</TableHead>
                <TableHead className="text-right">Adet</TableHead>
                <TableHead className="text-right">KDV</TableHead>
                <TableHead className="text-right">Tutar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {i.lines.map((l, n) => (
                <TableRow key={`${l.sku}-${n}`}>
                  <TableCell>
                    <p className="font-medium">{l.name}</p>
                    <p className="text-xs text-muted-foreground">{l.sku}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
                  <TableCell className="text-right tabular-nums">%{l.vatRate}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(l.lineGross, i.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <dl className="mt-4 ml-auto grid max-w-xs grid-cols-2 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Ara toplam</dt>
            <dd className="text-right tabular-nums">{formatAmount(i.totals.net, i.currency)}</dd>
            <dt className="text-muted-foreground">KDV</dt>
            <dd className="text-right tabular-nums">{formatAmount(i.totals.vat, i.currency)}</dd>
            <dt className="font-semibold">Genel toplam</dt>
            <dd className="text-right font-semibold tabular-nums">
              {formatAmount(i.totals.gross, i.currency)}
            </dd>
          </dl>
        </section>
        <section className="rounded-xl border bg-card p-4 shadow-xs">
          <h2 className="mb-3 font-semibold text-brand-navy">Durum</h2>
          <dl className="space-y-3">
            <Item label="Durum" value={<InvoiceStateBadge invoice={i} />} />
            <Item
              label="Sipariş"
              value={
                <Link href={`/orders/${i.orderId}`} className="hover:underline">
                  Siparişi aç
                </Link>
              }
            />
            <Item label="Mod" value={i.issueMode ? MODE_LABEL[i.issueMode] : null} />
            <Item label="Gönderim denemesi" value={String(i.issueAttempts)} />
            <Item label="Kesilme" value={i.sentAt ? formatDateTime(i.sentAt) : null} />
            <Item label="ETTN" value={<span className="font-mono text-xs">{i.ettn}</span>} />
            {i.note && <Item label="Not" value={i.note} />}
          </dl>
        </section>
      </div>

      <Dialog open={confirm === 'issue'} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fatura kesilsin mi?</DialogTitle>
            <DialogDescription>
              Fatura entegratöre gönderilir. Canlı modda yasal fatura oluşur ve aylık kotanızdan
              düşer; test modunda gerçek fatura kesilmez.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant="brand"
              disabled={action.isPending}
              onClick={() => run({ kind: 'issue' }, 'Fatura gönderildi')}
            >
              Faturayı kes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === 'cancel'} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Taslak iptal edilsin mi?</DialogTitle>
            <DialogDescription>
              Taslak iptal edilir; sipariş yeniden “Faturası kesilmemiş” listesine düşer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant="destructive"
              disabled={action.isPending}
              onClick={() => run({ kind: 'cancel-draft' }, 'Taslak iptal edildi')}
            >
              İptal et
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === 'resolve'} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Portalda fatura var mı?</DialogTitle>
            <DialogDescription>
              Entegratör portalında bu siparişin faturasını kontrol edin. Fatura oluşmuşsa portal
              fatura numarasını girin; oluşmamışsa taslak yeniden gönderilebilir hale gelir.
            </DialogDescription>
          </DialogHeader>
          <FormField id="provider-no" label="Portal fatura numarası" hint="Yalnızca fatura varsa">
            <Input
              id="provider-no"
              maxLength={100}
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={action.isPending}
              onClick={() =>
                run({ kind: 'resolve', result: 'not_sent' }, 'Gönderilmedi olarak işaretlendi')
              }
            >
              Fatura yok
            </Button>
            <Button
              variant="brand"
              disabled={action.isPending || invoiceNo.trim() === ''}
              onClick={() =>
                run(
                  { kind: 'resolve', result: 'sent', providerInvoiceNo: invoiceNo.trim() },
                  'Kesildi olarak işaretlendi',
                )
              }
            >
              Fatura var
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
