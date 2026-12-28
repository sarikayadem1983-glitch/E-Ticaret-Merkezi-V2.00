'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  RefreshCw,
  RotateCcw,
  Tag,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useProducts } from '@/hooks/catalog';
import { useCompanies, useSession } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount, formatPercent } from '@/lib/money';
import { channelName } from '@/lib/orders';
import { cn } from '@/lib/utils';

type CampaignStatus = 'scheduled' | 'active' | 'ended' | 'cancelled';
type DiscountType = 'percentage' | 'fixed_amount' | 'fixed_price';

interface CampaignItemRow {
  id: string;
  variantId: string;
  originalAmount: string;
  campaignAmount: string;
  currency: string;
  applied: boolean;
  reverted: boolean;
}

interface CampaignRow {
  id: string;
  companyId: string;
  name: string;
  channel: string;
  status: CampaignStatus;
  discountType: DiscountType;
  discountValue: string;
  startsAt: string;
  endsAt: string;
  activatedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  items: CampaignItemRow[];
}

interface ReconcileResult {
  activatedIds: string[];
  revertedIds: string[];
  asOf: string;
}

const CHANNELS = [
  'trendyol',
  'hepsiburada',
  'n11',
  'amazon',
  'web',
] as const;

const STATUS_META: Record<
  CampaignStatus,
  { label: string; className: string }
> = {
  scheduled: {
    label: 'Zamanlandı',
    className: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  active: {
    label: 'Aktif',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  ended: {
    label: 'Sona Erdi',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  cancelled: {
    label: 'İptal',
    className: 'bg-red-50 text-red-700 border-red-200',
  },
};

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export default function CampaignsPage() {
  const qc = useQueryClient();
  const session = useSession();
  const companiesQuery = useCompanies({
    page: 1,
    search: '',
    status: 'active',
    perPage: 100,
  });

  const companies = useMemo(
    () => companiesQuery.data?.data ?? [],
    [companiesQuery.data],
  );
  const {
    companyId: selectedCompanyId,
    setCompanyId: setSelectedCompanyId,
    locked: companyLocked,
  } = useCompanyFilter();
  const companyId = selectedCompanyId || companies[0]?.id || '';

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [channelFilter, setChannelFilter] = useState<string>('');

  // Create form state
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<string>('trendyol');
  const [discountType, setDiscountType] = useState<DiscountType>('percentage');
  const [discountValue, setDiscountValue] = useState('15');
  const [startsAt, setStartsAt] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 5 * 60 * 1000)),
  );
  const [endsAt, setEndsAt] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
  );
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setSelectedVariantIds([]);
    setNotice(null);
    setActionError(null);
  }

  const perms = session.data?.user.permissions ?? [];
  const canWrite =
    perms.includes('*') || perms.includes('products:write');

  const productsQuery = useProducts({
    page: 1,
    search: '',
    status: 'all',
    companyId,
    categoryId: '',
    brandId: '',
    perPage: 100,
  });

  const variantOptions = useMemo(() => {
    const list = productsQuery.data?.data ?? [];
    const out: {
      id: string;
      sku: string;
      productName: string;
      channelPrice: string | null;
      currency: string;
    }[] = [];
    for (const product of list) {
      for (const v of product.variants ?? []) {
        const match = v.prices?.find(
          (p) => p.channel.toLowerCase() === channel.toLowerCase(),
        );
        out.push({
          id: v.id,
          sku: v.sku,
          productName: product.name,
          channelPrice: match ? match.amount : null,
          currency: match?.currency ?? 'TRY',
        });
      }
    }
    return out;
  }, [productsQuery.data, channel]);

  const variantSkuById = useMemo(
    () => new Map(variantOptions.map((v) => [v.id, `${v.sku} (${v.productName})`])),
    [variantOptions],
  );

  const campaignsQuery = useQuery({
    queryKey: ['campaigns', companyId, statusFilter, channelFilter] as const,
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (channelFilter) qs.set('channel', channelFilter);
      const suffix = qs.toString() ? `?${qs}` : '';
      return bff<{ data: CampaignRow[] }>(
        `companies/${companyId}/campaigns${suffix}`,
      );
    },
    select: (r) => r.data,
    enabled: companyId !== '',
  });

  const createMutation = useMutation({
    mutationFn: () =>
      bff<{ data: CampaignRow }>(`companies/${companyId}/campaigns`, {
        method: 'POST',
        body: {
          name: name.trim(),
          channel,
          discountType,
          discountValue: discountValue.trim(),
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          variantIds: selectedVariantIds,
        },
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setNotice(`"${data.name}" kampanyası oluşturuldu (${data.items.length} varyant).`);
      setName('');
      setSelectedVariantIds([]);
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const activateMutation = useMutation({
    mutationFn: (campaignId: string) =>
      bff<{ data: CampaignRow }>(`campaigns/${campaignId}/activate`, {
        method: 'POST',
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setNotice(`"${data.name}" kampanyası aktifleştirildi ve kanal fiyatları güncellendi.`);
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const revertMutation = useMutation({
    mutationFn: (campaignId: string) =>
      bff<{ data: CampaignRow }>(`campaigns/${campaignId}/revert`, {
        method: 'POST',
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setNotice(`"${data.name}" kampanyası sonlandırıldı ve orijinal fiyatlar geri yüklendi.`);
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const reconcileMutation = useMutation({
    mutationFn: () =>
      bff<{ data: ReconcileResult }>(`companies/${companyId}/campaigns/reconcile`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setNotice(
        `Zamanlayıcı senkronizasyonu tamamlandı: ${data.activatedIds.length} aktifleştirildi, ${data.revertedIds.length} geri alındı.`,
      );
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  function toggleVariant(id: string) {
    setSelectedVariantIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kampanyalar"
        description="Pazaryeri kanal kampanyalarını planlayın, çakışma korumasıyla indirimleri uygulayın ve bitişte orijinal fiyatlara otomatik geri dönün."
        actions={
          canWrite && companyId ? (
            <Button
              variant="outline"
              size="sm"
              disabled={reconcileMutation.isPending}
              onClick={() => reconcileMutation.mutate()}
            >
              <RefreshCw
                className={cn(
                  'mr-2 h-4 w-4',
                  reconcileMutation.isPending && 'animate-spin',
                )}
              />
              Zamanlayıcıyı Senkronize Et
            </Button>
          ) : null
        }
      />

      {!canWrite && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            Bu hesap yalnızca görüntüleme yetkisine sahiptir. Kampanya oluşturmak, aktifleştirmek veya geri almak için <code>products:write</code> yetkisi gerekir.
          </AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert className="border-emerald-200 bg-emerald-50 text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {actionError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {/* Filters */}
      <div className="grid gap-4 saas-card p-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="campaign-company">Firma</Label>
          <NativeSelect
            id="campaign-company"
            value={companyId}
            disabled={companyLocked}
            title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
            onChange={(e) => {
              setSelectedCompanyId(e.target.value);
              setSelectedVariantIds([]);
            }}
          >
            {companies.length === 0 && <option value="">Firma bulunamadı</option>}
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="campaign-filter-channel">Kanal Filtresi</Label>
          <NativeSelect
            id="campaign-filter-channel"
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
          >
            <option value="">Tüm Kanallar</option>
            {CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {channelName(ch)}
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="campaign-filter-status">Durum Filtresi</Label>
          <NativeSelect
            id="campaign-filter-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">Tüm Durumlar</option>
            <option value="scheduled">Zamanlandı</option>
            <option value="active">Aktif</option>
            <option value="ended">Sona Erdi</option>
            <option value="cancelled">İptal</option>
          </NativeSelect>
        </div>
      </div>

      {/* Create Campaign Form */}
      {canWrite && companyId && (
        <form
          className="space-y-4 saas-card p-5"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold">Yeni Kampanya Oluştur</h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="cmp-name">Kampanya Adı</Label>
              <Input
                id="cmp-name"
                required
                minLength={2}
                maxLength={150}
                placeholder="Örn. Hafta Sonu %15 İndirim"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cmp-channel">Hedef Kanal</Label>
              <NativeSelect
                id="cmp-channel"
                value={channel}
                onChange={(e) => {
                  setChannel(e.target.value);
                  setSelectedVariantIds([]);
                }}
              >
                {CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    {channelName(ch)}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="cmp-discount-type">İndirim Tipi</Label>
                <NativeSelect
                  id="cmp-discount-type"
                  value={discountType}
                  onChange={(e) =>
                    setDiscountType(e.target.value as DiscountType)
                  }
                >
                  <option value="percentage">Yüzde (%)</option>
                  <option value="fixed_amount">Sabit İndirim Tutarı</option>
                  <option value="fixed_price">Sabit Kampanya Fiyatı</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cmp-discount-value">Değer</Label>
                <Input
                  id="cmp-discount-value"
                  required
                  inputMode="decimal"
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cmp-starts-at">Başlangıç</Label>
              <Input
                id="cmp-starts-at"
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cmp-ends-at">Bitiş</Label>
              <Input
                id="cmp-ends-at"
                type="datetime-local"
                required
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>
              Varyant Seçimi ({selectedVariantIds.length} seçili —{' '}
              {channelName(channel)} kanalında aktif fiyatı olanlar)
            </Label>
            {productsQuery.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : variantOptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Bu firmada kayıtlı ürün varyantı bulunamadı.
              </p>
            ) : (
              <div className="grid max-h-48 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-3">
                {variantOptions.map((v) => {
                  const checked = selectedVariantIds.includes(v.id);
                  const hasPrice = v.channelPrice !== null;
                  return (
                    <label
                      key={v.id}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-md border p-2 text-xs transition-colors',
                        checked
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:bg-muted/50',
                        !hasPrice && 'opacity-60',
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={!hasPrice}
                        onCheckedChange={() => toggleVariant(v.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {v.sku}
                        </span>
                        <span className="block truncate text-muted-foreground">
                          {v.productName}
                        </span>
                        <span className="block text-muted-foreground">
                          {hasPrice
                            ? formatAmount(v.channelPrice!, v.currency)
                            : `${channelName(channel)} fiyatı yok`}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={
                createMutation.isPending ||
                selectedVariantIds.length === 0 ||
                name.trim().length < 2
              }
            >
              {createMutation.isPending ? 'Oluşturuluyor…' : 'Kampanya Oluştur'}
            </Button>
          </div>
        </form>
      )}

      {/* Campaigns List */}
      <div className="saas-card">
        {campaignsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : campaignsQuery.isError ? (
          <div className="p-5">
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                {errorMessage(campaignsQuery.error)}
              </AlertDescription>
            </Alert>
          </div>
        ) : (campaignsQuery.data ?? []).length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Seçili filtrelere uygun kampanya bulunamadı.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kampanya</TableHead>
                <TableHead>Kanal</TableHead>
                <TableHead>İndirim</TableHead>
                <TableHead>Tarih Aralığı</TableHead>
                <TableHead>Varyant Fiyatları</TableHead>
                <TableHead>Durum</TableHead>
                <TableHead className="text-right">İşlem</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(campaignsQuery.data ?? []).map((c) => {
                const badge = STATUS_META[c.status];
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>{channelName(c.channel)}</TableCell>
                    <TableCell>
                      {c.discountType === 'percentage'
                        ? formatPercent(c.discountValue)
                        : c.discountType === 'fixed_price'
                          ? `Sabit ${formatAmount(
                              c.discountValue,
                              c.items[0]?.currency ?? 'TRY',
                            )}`
                          : `-${formatAmount(
                              c.discountValue,
                              c.items[0]?.currency ?? 'TRY',
                            )}`}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <div>{formatDateTime(c.startsAt)}</div>
                      <div>{formatDateTime(c.endsAt)}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="space-y-1">
                        {c.items.slice(0, 3).map((item) => (
                          <div key={item.id}>
                            <span className="text-muted-foreground">
                              {variantSkuById.get(item.variantId) ??
                                item.variantId.slice(0, 8)}
                              :{' '}
                            </span>
                            <span className="line-through text-muted-foreground">
                              {formatAmount(item.originalAmount, item.currency)}
                            </span>{' '}
                            →{' '}
                            <span className="font-semibold text-emerald-700">
                              {formatAmount(item.campaignAmount, item.currency)}
                            </span>
                          </div>
                        ))}
                        {c.items.length > 3 && (
                          <div className="text-muted-foreground">
                            +{c.items.length - 3} varyant daha
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn('font-medium', badge.className)}
                      >
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {canWrite && c.status === 'scheduled' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={activateMutation.isPending}
                          onClick={() => activateMutation.mutate(c.id)}
                        >
                          <Play className="mr-1.5 h-3.5 w-3.5" />
                          Aktifleştir
                        </Button>
                      )}
                      {canWrite && c.status === 'active' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={revertMutation.isPending}
                          onClick={() => revertMutation.mutate(c.id)}
                        >
                          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                          Geri Al
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
