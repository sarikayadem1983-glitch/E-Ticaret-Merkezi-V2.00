'use client';

import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useImportTrendyolProducts,
  usePullHepsiburadaOrders,
  usePullN11Orders,
  usePullTrendyolBuybox,
  usePullTrendyolOrders,
  usePullTrendyolProducts,
  usePullTrendyolQuestions,
  usePullTrendyolStockPrice,
  useRetrySyncJob,
  useSyncJobs,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import {
  statsSummary,
  SYNC_STATUS_LABELS,
  syncKindLabel,
  type SyncStatus,
} from '@/lib/integrations';

const dateFormat = new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'short',
  timeStyle: 'short',
});

const BADGE: Record<SyncStatus, 'muted' | 'secondary' | 'success' | 'destructive'> = {
  queued: 'muted',
  running: 'secondary',
  succeeded: 'success',
  failed: 'destructive',
};

/** Latest sync jobs of one account; failed jobs can be retried. */
export function SyncLog({
  companyId,
  accountId,
  channel,
}: {
  companyId: string;
  accountId: string;
  channel?: string;
}) {
  const [status, setStatus] = useState<SyncStatus | 'all'>('all');
  const jobs = useSyncJobs(companyId, accountId, status);
  const retry = useRetrySyncJob(companyId, accountId);
  const pull = usePullTrendyolProducts(companyId, accountId);
  const importAll = useImportTrendyolProducts(companyId, accountId);
  const [importLimit, setImportLimit] = useState('');
  const stockPrice = usePullTrendyolStockPrice(companyId, accountId);
  const orders = usePullTrendyolOrders(companyId, accountId, 'orders');
  const hbOrders = usePullHepsiburadaOrders(companyId, accountId);
  const n11Orders = usePullN11Orders(companyId, accountId);
  const claims = usePullTrendyolOrders(companyId, accountId, 'claims');
  const questions = usePullTrendyolQuestions(companyId, accountId);
  const buybox = usePullTrendyolBuybox(companyId, accountId);
  const [orderDays, setOrderDays] = useState('14');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-brand-navy">Senkron logu</h3>
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pull.isPending}
            title="Yalnız okur; Trendyol'da hiçbir şey değişmez."
            onClick={() =>
              pull.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Ürün çekme işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Ürünleri Trendyol'dan çek ve eşleştir"}
          </Button>
        )}
        {channel === 'trendyol' && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={5000}
              step={1}
              value={importLimit}
              onChange={(e) => setImportLimit(e.target.value)}
              placeholder="Adet (boş = hepsi)"
              aria-label="İçe aktarılacak ürün adedi"
              className="h-8 w-40 text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={importAll.isPending}
              title="Eşleşmeyen Trendyol ürünleri uygulamada taslak ürün olarak açılır. Trendyol'da hiçbir şey değişmez."
              onClick={() => {
                const text = importLimit.trim();
                const limit = text === '' ? undefined : Number(text);
                if (
                  limit !== undefined &&
                  (!Number.isInteger(limit) || limit < 1 || limit > 5000)
                ) {
                  toast.error('Adet 1 ile 5000 arasında tam sayı olmalı.');
                  return;
                }
                importAll.mutate(limit, {
                  onSuccess: (r) =>
                    toast.success(
                      r.data.duplicate
                        ? 'Bu dakika içinde başlatılmış iş zaten var.'
                        : 'İçe aktarma işi kuyruğa alındı.',
                    ),
                  onError: (e) => toast.error(errorMessage(e)),
                });
              }}
            >
              Eşleşmeyenleri taslak ürün olarak içe aktar
            </Button>
          </div>
        )}
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={stockPrice.isPending}
            title="Trendyol satış fiyatı uygulamaya yazılır; stok yalnız hiç stok hareketi olmayan ürünlere bir kez açılış olarak girilir. Trendyol'da hiçbir şey değişmez."
            onClick={() =>
              stockPrice.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Stok ve fiyat okuma işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Stok ve fiyatı Trendyol'dan oku"}
          </Button>
        )}
        {(channel === 'trendyol' || channel === 'hepsiburada' || channel === 'n11') && (
          <Select value={orderDays} onValueChange={setOrderDays}>
            <SelectTrigger className="w-32" aria-label="Sipariş çekme aralığı">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Son 1 gün</SelectItem>
              <SelectItem value="3">Son 3 gün</SelectItem>
              <SelectItem value="7">Son 7 gün</SelectItem>
              <SelectItem value="14">Son 14 gün</SelectItem>
            </SelectContent>
          </Select>
        )}
        {channel === 'hepsiburada' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={hbOrders.isPending}
            title="Seçilen aralıktaki (en çok 14 gün) siparişler alınır; stok durumlara göre ayrılır veya düşülür. Hepsiburada'da hiçbir şey değişmez."
            onClick={() =>
              hbOrders.mutate(Number(orderDays), {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Sipariş çekme işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Siparişleri Hepsiburada'dan çek"}
          </Button>
        )}
        {channel === 'n11' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={n11Orders.isPending}
            title="Seçilen aralıktaki (en çok 14 gün) siparişler alınır; stok durumlara göre ayrılır veya düşülür. n11'de hiçbir şey değişmez."
            onClick={() =>
              n11Orders.mutate(Number(orderDays), {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Sipariş çekme işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Siparişleri n11'den çek"}
          </Button>
        )}
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={orders.isPending}
            title="Seçilen aralıktaki (en çok 14 gün) paketler sipariş olarak alınır; stok durumlara göre ayrılır veya düşülür. Trendyol'da hiçbir şey değişmez."
            onClick={() =>
              orders.mutate(Number(orderDays), {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Sipariş çekme işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Siparişleri Trendyol'dan çek"}
          </Button>
        )}
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={claims.isPending}
            title="Son 30 günde açılan iadeler okunur; kabul edilen her iade kalemi stoğa bir kez döner. Trendyol'da iade onaylanmaz veya reddedilmez."
            onClick={() =>
              claims.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'İade okuma işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"İadeleri Trendyol'dan oku"}
          </Button>
        )}
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={questions.isPending}
            title="Son 30 günün müşteri soruları salt okuma ile çekilir. Trendyol'da hiçbir şey değişmez."
            onClick={() =>
              questions.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Soru çekme işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            Soruları çek
          </Button>
        )}
        {channel === 'trendyol' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={buybox.isPending}
            title="Bağlı ürünlerin Trendyol Buybox durumu salt okuma ile çekilir. Fiyat değiştirilmez."
            onClick={() =>
              buybox.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    r.data.duplicate
                      ? 'Bu dakika içinde başlatılmış iş zaten var.'
                      : 'Buybox okuma işi kuyruğa alındı.',
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {"Buybox'ı oku"}
          </Button>
        )}
        <Select value={status} onValueChange={(v) => setStatus(v as SyncStatus | 'all')}>
          <SelectTrigger className="w-40" aria-label="Durum filtresi">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tümü</SelectItem>
            {(Object.keys(SYNC_STATUS_LABELS) as SyncStatus[]).map((s) => (
              <SelectItem key={s} value={s}>
                {SYNC_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {jobs.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(jobs.error)}</AlertDescription>
        </Alert>
      ) : !jobs.data ? (
        <Skeleton className="h-24 w-full" />
      ) : jobs.data.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Henüz senkron işi yok. Ürün, stok ve sipariş senkronları Trendyol entegrasyonu açıldığında
          burada görünecek.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>İş</TableHead>
              <TableHead>Durum</TableHead>
              <TableHead>Sonuç</TableHead>
              <TableHead>Zaman</TableHead>
              <TableHead className="sr-only">İşlem</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.data.data.map((job) => (
              <TableRow key={job.id}>
                <TableCell className="text-xs">{syncKindLabel(job.kind)}</TableCell>
                <TableCell>
                  <Badge variant={BADGE[job.status]}>{SYNC_STATUS_LABELS[job.status]}</Badge>
                </TableCell>
                <TableCell className="max-w-sm text-sm whitespace-normal">
                  {job.errorMessage ?? (statsSummary(job.stats) || '—')}
                  <span className="block text-xs text-muted-foreground">
                    Toplam deneme: {job.attempts}
                  </span>
                </TableCell>
                <TableCell className="text-sm">
                  {dateFormat.format(new Date(job.finishedAt ?? job.startedAt ?? job.queuedAt))}
                </TableCell>
                <TableCell className="text-right">
                  {job.status === 'failed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={retry.isPending}
                      onClick={() =>
                        retry.mutate(job.id, {
                          onSuccess: () => toast.success('İş yeniden kuyruğa alındı'),
                          onError: (e) => toast.error(errorMessage(e)),
                        })
                      }
                    >
                      <RotateCcw aria-hidden />
                      Yeniden dene
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
