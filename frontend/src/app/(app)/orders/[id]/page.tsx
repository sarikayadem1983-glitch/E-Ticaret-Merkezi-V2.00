'use client';

import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Info,
  Package,
  Search,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { CargoSection } from '@/components/orders/cargo';
import { OrderStatusBadge } from '@/components/orders/common';
import { HepsiburadaActionsSection } from '@/components/orders/hepsiburada-actions';
import { IconTile, InfoCard } from '@/components/orders/info-card';
import { LinkItemDialog } from '@/components/orders/link-item-dialog';
import { N11ActionsSection } from '@/components/orders/n11-actions';
import { ReturnsSection } from '@/components/orders/returns';
import { TrendyolCarrierSection } from '@/components/orders/trendyol-carrier';
import { TrendyolStatusSection } from '@/components/orders/trendyol-status';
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
import { useChangeOrderStatus, useOrder, useReserveOrder } from '@/hooks/orders';
import { useCompany, useSession } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import { hasInvoice, invoicePdfUrl } from '@/lib/order-actions';
import { formatAmount, formatPercent } from '@/lib/money';
import {
  channelName,
  FINAL_STATUSES,
  formatDateTime,
  HISTORY_SOURCE_LABEL,
  isOrderStatus,
  nextStatuses,
  ORDER_STATUS_LABEL,
  type OrderStatus,
} from '@/lib/orders';
import type { OrderItem } from '@/lib/types';

/** Shows barcode instead of the placeholder "merchantSku" returned by marketplaces. */
function displayItemSku(item: Pick<OrderItem, 'sku' | 'barcode'>): string {
  if (item.sku.trim().toLowerCase() === 'merchantsku') {
    return item.barcode?.trim() || '—';
  }
  return item.sku;
}

/** Statuses before shipping: stock can still be reserved (backend checks again). */
const RESERVABLE: readonly OrderStatus[] = ['awaiting', 'created', 'picking', 'invoiced', 'unpacked', 'repack'];

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const order = useOrder(id);
  const session = useSession();
  const change = useChangeOrderStatus(id);
  const reserve = useReserveOrder(id);
  const company = useCompany(order.data?.companyId ?? '');
  const [confirm, setConfirm] = useState<OrderStatus | null>(null);
  const [linkItem, setLinkItem] = useState<OrderItem | null>(null);
  const [q, setQ] = useState('');
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const perms = session.data?.user.permissions ?? [];
  const canWrite = perms.includes('*') || perms.includes('orders:write');
  const canStock = perms.includes('*') || perms.includes('inventory:write');

  if (order.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (order.isError || !order.data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(order.error)}</AlertDescription>
      </Alert>
    );
  }
  const o = order.data;
  const next = canWrite ? nextStatuses(o) : [];
  const title = o.externalOrderNo ?? `Sipariş #${o.id.slice(0, 8)}`;

  const apply = (status: OrderStatus) =>
    change.mutate(status, {
      onSuccess: () => {
        toast.success(`Durum: ${ORDER_STATUS_LABEL[status]}`);
        setConfirm(null);
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        setConfirm(null);
      },
    });

  const needle = q.trim().toLowerCase();
  const items = needle
    ? o.items.filter(
        (i) =>
          i.name.toLowerCase().includes(needle) ||
          i.sku.toLowerCase().includes(needle) ||
          (i.barcode?.toLowerCase().includes(needle) ?? false),
      )
    : o.items;
  const showStock = canStock && RESERVABLE.includes(o.status);
  const invoiced = hasInvoice(o);

  const openInvoice = async () => {
    setInvoiceBusy(true);
    try {
      setInvoiceUrl(await invoicePdfUrl(o));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setInvoiceBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Link
        href="/orders"
        className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Siparişler
      </Link>

      <PageHeader
        title={title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            <span>
              {channelName(o.channel)} · {formatDateTime(o.orderedAt)}
              {company.data ? ` · ${company.data.legalName}` : ''}
            </span>
          </span>
        }
      />
      {o.channel !== 'manual' && (
        <p className="flex items-start gap-2 rounded-xl border border-[var(--border-default)] bg-white px-4 py-3 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-[#c2410c]" aria-hidden />
          <span>
            Bu sipariş pazaryerinden geliyor; durumu pazaryerinden güncellenir.
            {o.channel === 'trendyol'
              ? ' Trendyol’a yalnızca “Trendyol’da durum bildir” ile, onayınızla bilgi gönderilir.'
              : o.channel === 'hepsiburada'
                ? ' Hepsiburada’ya yalnızca “Hepsiburada işlemleri” ile, onayınızla bilgi gönderilir.'
                : o.channel === 'n11'
                  ? ' n11’e yalnızca “n11 işlemleri” ile, onayınızla bilgi gönderilir.'
                  : ' Buradan pazaryerine hiçbir değişiklik gönderilmez.'}
          </span>
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <CargoSection order={o} />
        <TrendyolCarrierSection order={o} canWrite={canWrite} />
        <TrendyolStatusSection order={o} canWrite={canWrite} />
        <HepsiburadaActionsSection order={o} canWrite={canWrite} />
        <N11ActionsSection order={o} canWrite={canWrite} />
        {showStock && (
          <InfoCard icon={CheckCircle2} tone="green" title="Stok işlemleri">
            {o.stockReserved ? (
              <p className="text-muted-foreground">
                Stok ayrıldı; kargoya verilince düşülür, iptalde serbest kalır.
              </p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  Stok, firmanın varsayılan deposundan ayrılır; kargoya verilince düşülür.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 rounded-full border-emerald-300 text-emerald-700"
                  disabled={reserve.isPending}
                  onClick={() =>
                    reserve.mutate(undefined, {
                      onSuccess: () => toast.success('Stok ayrıldı'),
                      onError: (e) => toast.error(errorMessage(e)),
                    })
                  }
                >
                  Stok ayır
                </Button>
              </>
            )}
          </InfoCard>
        )}
        <InfoCard icon={FileText} tone="orange" title="Fatura">
          {invoiced ? (
            <>
              <p className="text-muted-foreground">Fatura kesildi; görüntüle veya indir.</p>
              {invoiceUrl ? (
                <Button asChild variant="outline" size="sm" className="mt-3 rounded-full border-orange-300 text-orange-600">
                  <a href={invoiceUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-4" aria-hidden /> Faturayı aç
                  </a>
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 rounded-full border-orange-300 text-orange-600"
                  disabled={invoiceBusy}
                  onClick={() => void openInvoice()}
                >
                  Fatura Görüntüle
                </Button>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              {o.invoiceHoldAt
                ? `Fatura kural tarafından durduruldu (${o.invoiceHoldNote}). Durdurmayı Siparişler listesinden kaldırabilirsiniz.`
                : 'Fatura henüz kesilmedi. Siparişler listesinden kesebilirsiniz.'}
            </p>
          )}
        </InfoCard>
      </div>

      {next.length > 0 && (
        <section aria-label="Durum değiştir" className="rounded-2xl border bg-card p-5 shadow-sm">
          <h2 className="font-semibold text-brand-navy">Durumu değiştir</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {next.map((s) => (
              <Button
                key={s}
                variant={FINAL_STATUSES.includes(s) ? 'outline' : 'secondary'}
                className="min-h-10 rounded-full"
                disabled={change.isPending}
                onClick={() => (FINAL_STATUSES.includes(s) ? setConfirm(s) : apply(s))}
              >
                {ORDER_STATUS_LABEL[s]}
              </Button>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-4">
            <IconTile icon={Package} tone="indigo" />
            <div>
              <h2 className="text-lg font-semibold text-brand-navy">Ürünler</h2>
              <p className="text-sm text-muted-foreground">Siparişinizde yer alan ürünler</p>
            </div>
          </div>
          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Ürün ara..."
              aria-label="Üründe ara"
              className="h-10 rounded-full bg-background pl-9"
            />
          </div>
        </div>
        <Table className="hidden md:table">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="pl-5">Ürün</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead className="text-right">Adet</TableHead>
              <TableHead className="text-right">Birim fiyat</TableHead>
              <TableHead className="text-right">İndirim</TableHead>
              <TableHead className="text-right">KDV</TableHead>
              <TableHead className="pr-5 text-right">Tutar</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="pl-5">
                  <div className="flex items-center gap-3">
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground">
                      <Package className="size-5" aria-hidden />
                    </span>
                    <span className="font-semibold text-brand-navy">
                      {i.name}
                      {!i.variantId && (
                        <span className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
                          <span className="rounded-full border border-orange-300 px-2 py-0.5 text-xs font-normal text-orange-600">
                            eşleşmedi
                          </span>
                          {canWrite && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-xs font-normal"
                              onClick={() => setLinkItem(i)}
                            >
                              Ürüne bağla
                            </Button>
                          )}
                        </span>
                      )}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{displayItemSku(i)}</TableCell>
                <TableCell className="text-right tabular-nums">{i.quantity}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatAmount(i.unitPrice, o.currency)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatAmount(i.discount, o.currency)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {i.vatRate === null ? '—' : formatPercent(i.vatRate.replace(/\.00$/, ''))}
                </TableCell>
                <TableCell className="pr-5 text-right font-semibold tabular-nums">
                  {formatAmount(i.lineTotal, o.currency)}
                </TableCell>
              </TableRow>
            ))}
            {items.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  Eşleşen ürün yok.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <ul className="divide-y md:hidden">
          {items.map((i) => (
            <li key={i.id} className="p-4">
              <div className="flex justify-between gap-3">
                <span className="font-medium">
                  {i.name}
                  {!i.variantId && (
                    <span className="ml-2 rounded-full border border-orange-300 px-2 py-0.5 text-xs font-normal text-orange-600">
                      eşleşmedi
                    </span>
                  )}
                </span>
                <span className="font-medium tabular-nums">
                  {formatAmount(i.lineTotal, o.currency)}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs text-muted-foreground">
                {displayItemSku(i)}
              </p>
              {!i.variantId && canWrite && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 h-7 px-2.5 text-xs"
                  onClick={() => setLinkItem(i)}
                >
                  Ürüne bağla
                </Button>
              )}
              <p className="mt-0.5 text-sm text-muted-foreground">
                {i.quantity} × {formatAmount(i.unitPrice, o.currency)}
                {i.discount !== '0.00' && ` − ${formatAmount(i.discount, o.currency)}`}
              </p>
            </li>
          ))}
        </ul>
        <dl className="ml-auto max-w-sm space-y-1.5 px-5 py-4 text-sm">
          {(
            [
              ['Ara toplam', o.subtotal],
              ['Satıcı indirimi', o.discountTotal],
              ['Pazaryeri indirimi', o.channelDiscountTotal],
              ['Kargo', o.shippingTotal],
            ] as const
          )
            .filter(([label, v]) => label === 'Ara toplam' || v !== '0.00')
            .map(([label, v]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt>{label}</dt>
                <dd className="tabular-nums">{formatAmount(v, o.currency)}</dd>
              </div>
            ))}
          <div className="flex justify-between gap-3 border-t pt-2 text-lg font-bold text-brand-navy">
            <dt>Toplam</dt>
            <dd className="tabular-nums">{formatAmount(o.total, o.currency)}</dd>
          </div>
        </dl>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <ReturnsSection order={o} canWrite={canWrite} canStock={canStock} />

        <section className="rounded-2xl border bg-card shadow-sm">
          <div className="flex items-center gap-4 border-b p-5">
            <IconTile icon={Clock} tone="violet" />
            <h2 className="text-lg font-semibold text-brand-navy">Durum geçmişi</h2>
          </div>
          <ol className="divide-y">
            {[...o.statusHistory].reverse().map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span className="inline-flex items-center gap-2">
                  {isOrderStatus(h.toStatus) ? <OrderStatusBadge status={h.toStatus} /> : h.toStatus}
                  <span className="text-muted-foreground">
                    {HISTORY_SOURCE_LABEL[h.source] ?? h.source}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums text-muted-foreground">
                  {formatDateTime(h.changedAt)}
                  <ChevronRight className="size-4" aria-hidden />
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm ? `Sipariş “${ORDER_STATUS_LABEL[confirm]}” olarak işaretlensin mi?` : ''}
            </DialogTitle>
            <DialogDescription>
              Bu son bir durumdur; sonrasında sipariş durumu değiştirilemez.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Vazgeç
            </Button>
            <Button
              variant="destructive"
              disabled={change.isPending}
              onClick={() => confirm && apply(confirm)}
            >
              Onayla
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {linkItem && (
        <LinkItemDialog
          orderId={o.id}
          companyId={o.companyId}
          item={linkItem}
          onClose={() => setLinkItem(null)}
        />
      )}
    </div>
  );
}
