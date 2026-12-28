'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Layers,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useProducts } from '@/hooks/catalog';
import { useCompanies, useSession } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { formatKurusTry } from '@/lib/billing';
import { channelName } from '@/lib/orders';
import { cn } from '@/lib/utils';

type AiChannel = 'trendyol' | 'hepsiburada' | 'n11' | 'amazon' | 'generic';
type SuggestionStatus = 'pending' | 'applied' | 'rejected';

interface AiSuggestionRow {
  id: string;
  companyId: string;
  productId: string;
  channel: AiChannel;
  status: SuggestionStatus;
  suggestedTitle: string;
  suggestedDescription: string;
  suggestedKeywords: string[];
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostKurus: number;
  approvedBy: string | null;
  appliedAt: string | null;
  createdAt: string;
  injectionDetected?: boolean;
}

interface AiUsageData {
  period: string;
  limit: number;
  requestsCount: number;
  totalTokens: number;
  totalCostKurus: number;
}

interface BulkEnrichData {
  channel: AiChannel;
  totalTargeted: number;
  processedCount: number;
  skippedQuotaCount: number;
  stoppedByQuota: boolean;
  remainingQuota: number;
}

const AI_CHANNELS: { value: AiChannel; label: string }[] = [
  { value: 'trendyol', label: 'Trendyol' },
  { value: 'hepsiburada', label: 'Hepsiburada' },
  { value: 'n11', label: 'N11' },
  { value: 'amazon', label: 'Amazon' },
  { value: 'generic', label: 'Genel Katalog' },
];

const STATUS_META: Record<
  SuggestionStatus,
  { label: string; className: string }
> = {
  pending: {
    label: 'Onay Bekliyor',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  applied: {
    label: 'Ürüne Uygulandı',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  rejected: {
    label: 'Reddedildi',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export default function AiUploadPage() {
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

  const [selectedProductId, setSelectedProductId] = useState('');
  const [channel, setChannel] = useState<AiChannel>('trendyol');
  const [hints, setHints] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);
  const [injectionWarning, setInjectionWarning] = useState(false);
  const [bulkSummary, setBulkSummary] = useState<BulkEnrichData | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setSelectedProductId('');
    setBulkSummary(null);
    setNotice(null);
    setActionError(null);
  }

  const perms = session.data?.user.permissions ?? [];
  const canWrite = perms.includes('*') || perms.includes('products:write');

  const productsQuery = useProducts({
    page: 1,
    search: '',
    status: 'all',
    companyId,
    categoryId: '',
    brandId: '',
    perPage: 100,
  });

  const products = useMemo(
    () => productsQuery.data?.data ?? [],
    [productsQuery.data],
  );
  const productId = selectedProductId || products[0]?.id || '';
  const productNameById = useMemo(
    () => new Map(products.map((p) => [p.id, p.name])),
    [products],
  );

  const usageQuery = useQuery({
    queryKey: ['ai-upload', 'usage'] as const,
    queryFn: () => bff<{ data: AiUsageData }>('ai-upload/usage'),
    select: (r) => r.data,
  });

  const suggestionsQuery = useQuery({
    queryKey: ['ai-upload', 'suggestions', companyId, statusFilter] as const,
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      const suffix = qs.toString() ? `?${qs}` : '';
      return bff<{ data: AiSuggestionRow[] }>(
        `companies/${companyId}/ai-upload/suggestions${suffix}`,
      );
    },
    select: (r) => r.data,
    enabled: companyId !== '',
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      bff<{ data: AiSuggestionRow }>(
        `companies/${companyId}/ai-upload/suggestions`,
        {
          method: 'POST',
          body: {
            productId,
            channel,
            ...(hints.trim() ? { hints: hints.trim() } : {}),
          },
        },
      ),
    onSuccess: ({ data }) => {
      setActionError(null);
      setInjectionWarning(Boolean(data.injectionDetected));
      setNotice(
        'Yeni AI önerisi "Onay Bekliyor" olarak oluşturuldu. Ürün verisi siz onaylayana kadar değiştirilmez.',
      );
      setHints('');
      void qc.invalidateQueries({ queryKey: ['ai-upload'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const bulkEnrichMutation = useMutation({
    mutationFn: () =>
      bff<{ data: BulkEnrichData }>(
        `companies/${companyId}/ai-upload/bulk-enrich`,
        {
          method: 'POST',
          body: {
            channel,
            ...(hints.trim() ? { hints: hints.trim() } : {}),
          },
        },
      ),
    onSuccess: ({ data }) => {
      setActionError(null);
      setBulkSummary(data);
      setNotice(
        `Toplu zenginleştirme tamamlandı: ${data.processedCount}/${data.totalTargeted} ürün için onay bekleyen öneri üretildi.`,
      );
      void qc.invalidateQueries({ queryKey: ['ai-upload'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const applyMutation = useMutation({
    mutationFn: (suggestionId: string) =>
      bff<{ data: AiSuggestionRow }>(
        `ai-upload/suggestions/${suggestionId}/apply`,
        {
          method: 'POST',
          body: { confirm: true },
        },
      ),
    onSuccess: () => {
      setActionError(null);
      setNotice('AI önerisi onaylandı ve ürün başlık/açıklaması güncellendi.');
      void qc.invalidateQueries({ queryKey: ['ai-upload'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (suggestionId: string) =>
      bff<{ data: AiSuggestionRow }>(
        `ai-upload/suggestions/${suggestionId}/reject`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      setActionError(null);
      setNotice('AI önerisi reddedildi.');
      void qc.invalidateQueries({ queryKey: ['ai-upload'] });
    },
    onError: (err) => {
      setNotice(null);
      setActionError(errorMessage(err));
    },
  });

  const usage = usageQuery.data;
  const quotaPct = usage
    ? Math.min(100, Math.round((usage.requestsCount / Math.max(1, usage.limit)) * 100))
    : 0;
  const quotaFull = usage !== undefined && usage.requestsCount >= usage.limit;

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Ürün Önerisi"
        description="Pazaryeri uyumlu ürün başlığı, açıklaması ve anahtar kelime önerileri üretin. Tüm öneriler insan onayı olmadan ürüne uygulanmaz."
      />

      {!canWrite && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            Bu hesap yalnızca görüntüleme yetkisine sahiptir. Öneri üretmek, onaylamak veya reddetmek için <code>products:write</code> yetkisi gerekir.
          </AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert className="border-emerald-200 bg-emerald-50 text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {injectionWarning && (
        <Alert className="border-amber-200 bg-amber-50 text-amber-900">
          <ShieldAlert className="h-4 w-4 text-amber-700" />
          <AlertDescription>
            Girdi metninde şüpheli komut/prompt enjeksiyonu kalıbı tespit edilip temizlendi. Öneriyi uygulamadan önce kontrol edin.
          </AlertDescription>
        </Alert>
      )}

      {actionError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {/* Quota & Cost Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="saas-card p-4">
          <div className="text-xs text-muted-foreground">
            Aylık AI İstek Kotası ({usage?.period ?? '—'})
          </div>
          {usageQuery.isLoading ? (
            <Skeleton className="mt-2 h-7 w-24" />
          ) : (
            <>
              <div className="mt-1 text-2xl font-semibold">
                {usage?.requestsCount ?? 0} / {usage?.limit ?? 100}
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    'h-full transition-all',
                    quotaPct >= 90 ? 'bg-red-500' : 'bg-primary',
                  )}
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
            </>
          )}
        </div>

        <div className="saas-card p-4">
          <div className="text-xs text-muted-foreground">Toplam Token</div>
          <div className="mt-1 text-2xl font-semibold">
            {usageQuery.isLoading
              ? '—'
              : (usage?.totalTokens ?? 0).toLocaleString('tr-TR')}
          </div>
        </div>

        <div className="saas-card p-4">
          <div className="text-xs text-muted-foreground">
            Tahmini Aylık Maliyet
          </div>
          <div className="mt-1 text-2xl font-semibold">
            {usageQuery.isLoading
              ? '—'
              : formatKurusTry(usage?.totalCostKurus ?? 0)}
          </div>
        </div>
      </div>

      {/* Company & Filter Bar */}
      <div className="grid gap-4 saas-card p-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ai-company">Firma</Label>
          <NativeSelect
            id="ai-company"
            value={companyId}
            disabled={companyLocked}
            title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
            onChange={(e) => {
              setSelectedCompanyId(e.target.value);
              setSelectedProductId('');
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
          <Label htmlFor="ai-status-filter">Öneri Durum Filtresi</Label>
          <NativeSelect
            id="ai-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">Tümü</option>
            <option value="pending">Onay Bekliyor</option>
            <option value="applied">Uygulandı</option>
            <option value="rejected">Reddedildi</option>
          </NativeSelect>
        </div>
      </div>

      {/* Generate Single & Bulk Enrich */}
      {canWrite && companyId && (
        <div className="grid gap-4 lg:grid-cols-3">
          <form
            className="space-y-4 saas-card p-5 lg:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              generateMutation.mutate();
            }}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="text-base font-semibold">Tekil AI Öneri Üret</h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ai-product">Ürün</Label>
                <NativeSelect
                  id="ai-product"
                  value={productId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                >
                  {products.length === 0 && (
                    <option value="">Firmada ürün yok</option>
                  )}
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ai-channel">Hedef Kanal</Label>
                <NativeSelect
                  id="ai-channel"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as AiChannel)}
                >
                  {AI_CHANNELS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-hints">Ek İpucu / Vurgu (Opsiyonel)</Label>
              <Input
                id="ai-hints"
                maxLength={500}
                placeholder="Örn. %100 pamuklu, hızlı kargo, hediye paketine uygun"
                value={hints}
                onChange={(e) => setHints(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Öneriler yalnızca taslak olarak kaydedilir; onay verilmeden ürün değiştirilmez.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {quotaFull && (
                  <span role="status" className="text-xs font-medium text-destructive">
                    Aylık AI kotası doldu, ay başında yenilenir.
                  </span>
                )}
                <Button
                  type="submit"
                  disabled={generateMutation.isPending || !productId || quotaFull}
                >
                  {generateMutation.isPending ? 'Üretiliyor…' : 'Öneri Üret'}
                </Button>
              </div>
            </div>
          </form>

          <div className="flex flex-col justify-between space-y-4 saas-card p-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary" />
                <h2 className="text-base font-semibold">
                  Toplu Zenginleştirme
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Seçili firmadaki ürünler için toplu olarak onay bekleyen AI önerileri üretir. Aylık kota dolduğunda güvenle durur ve kısmi sonuç raporlar.
              </p>
              {bulkSummary && (
                <div className="rounded-lg bg-muted/60 p-3 text-xs space-y-1">
                  <div>
                    İşlenen: <strong>{bulkSummary.processedCount}</strong> /{' '}
                    {bulkSummary.totalTargeted}
                  </div>
                  <div>
                    Kota sebebiyle atlanan:{' '}
                    <strong>{bulkSummary.skippedQuotaCount}</strong>
                  </div>
                  <div>
                    Kalan aylık kota:{' '}
                    <strong>{bulkSummary.remainingQuota}</strong>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              {quotaFull && (
                <p role="status" className="text-xs font-medium text-destructive">
                  Aylık AI kotası doldu, ay başında yenilenir.
                </p>
              )}
              <Button
                variant="outline"
                className="w-full"
                disabled={bulkEnrichMutation.isPending || products.length === 0 || quotaFull}
                onClick={() => bulkEnrichMutation.mutate()}
              >
                {bulkEnrichMutation.isPending
                  ? 'Toplu İşleniyor…'
                  : `${products.length} Ürün İçin Toplu Üret`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Suggestions List */}
      <div className="space-y-3">
        {suggestionsQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        ) : suggestionsQuery.isError ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              {errorMessage(suggestionsQuery.error)}
            </AlertDescription>
          </Alert>
        ) : (suggestionsQuery.data ?? []).length === 0 ? (
          <div className="saas-card p-8 text-center text-sm text-muted-foreground">
            Henüz kayıtlı AI ürün önerisi bulunmuyor.
          </div>
        ) : (
          (suggestionsQuery.data ?? []).map((s) => {
            const meta = STATUS_META[s.status];
            return (
              <div
                key={s.id}
                className="space-y-3 saas-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {s.suggestedTitle}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn('text-xs', meta.className)}
                      >
                        {meta.label}
                      </Badge>
                      <Badge variant="secondary" className="text-xs">
                        {s.channel === 'generic'
                          ? 'Genel Katalog'
                          : channelName(s.channel)}
                      </Badge>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Ürün:{' '}
                      {productNameById.get(s.productId) ??
                        s.productId.slice(0, 8)}{' '}
                      · Model: {s.model} · Token:{' '}
                      {s.promptTokens + s.completionTokens} · Tahmini maliyet:{' '}
                      {formatKurusTry(s.estimatedCostKurus)}
                    </div>
                  </div>

                  {canWrite && s.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={applyMutation.isPending}
                        onClick={() => applyMutation.mutate(s.id)}
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" />
                        Onayla ve Uygula
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={rejectMutation.isPending}
                        onClick={() => rejectMutation.mutate(s.id)}
                      >
                        <X className="mr-1.5 h-3.5 w-3.5" />
                        Reddet
                      </Button>
                    </div>
                  )}
                </div>

                <p className="whitespace-pre-line text-sm text-muted-foreground">
                  {s.suggestedDescription}
                </p>

                {s.suggestedKeywords.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {s.suggestedKeywords.map((kw) => (
                      <Badge key={kw} variant="outline" className="text-xs">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
