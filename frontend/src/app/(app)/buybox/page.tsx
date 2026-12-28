"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Info, Store } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MarketplaceBadge } from "@/components/marketplace-badge";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyFilter } from "@/hooks/use-company-filter";
import { ApiError, errorMessage } from "@/lib/api";
import { formatAmount } from "@/lib/money";
import { formatDateTime } from "@/lib/orders";
import { cn } from "@/lib/utils";
import {
  BUYBOX_STATUS_LABEL,
  CHANNEL_BUYBOX_KEY,
  fetchChannelBuybox,
  priceDiff,
  totalPages,
  type ChannelBuyboxStatus,
} from "@/services/channel-buybox";

const PER_PAGE = 20;

type BuyboxFilter = "ALL" | ChannelBuyboxStatus;

const STATUS_BADGE: Record<ChannelBuyboxStatus, string> = {
  WON: "bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]",
  LOST: "bg-[var(--danger-red-soft)] text-[var(--danger-red)]",
  UNKNOWN: "bg-slate-100 text-slate-700",
};

const FILTER_TABS: readonly [BuyboxFilter, string][] = [
  ["ALL", "Tümü"],
  ["LOST", "Kaybedilen"],
  ["UNKNOWN", "Bilinmiyor"],
  ["WON", "Kazanan"],
];

export default function BuyboxPage() {
  const { companyId } = useCompanyFilter();
  const [filter, setFilter] = useState<BuyboxFilter>("ALL");
  const [page, setPage] = useState(1);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPage(1);
  }

  const buybox = useQuery({
    queryKey: [...CHANNEL_BUYBOX_KEY, companyId, filter, page, PER_PAGE],
    queryFn: () =>
      fetchChannelBuybox({
        companyId: companyId || undefined,
        status: filter === "ALL" ? undefined : filter,
        page,
        perPage: PER_PAGE,
      }),
    placeholderData: keepPreviousData,
  });

  const rows = buybox.data?.data ?? [];
  const meta = buybox.data?.meta;
  const total = meta?.total ?? 0;
  const pages = totalPages(total, meta?.per_page ?? PER_PAGE);
  // A pull can shrink the list while a later page is open.
  if (meta && !buybox.isPlaceholderData && page > pages) setPage(pages);

  const selectFilter = (next: BuyboxFilter) => {
    setFilter(next);
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Buybox Takibi"
        description="Pazaryerinden okunan Buybox sırası ve fiyat karşılaştırması."
      />

      <Alert>
        <Info className="size-4" aria-hidden />
        <AlertDescription>Fiyat otomatik değiştirilmez.</AlertDescription>
      </Alert>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="saas-card p-4">
          <div className="text-xs font-medium text-slate-500">Kazanan</div>
          <div className="mt-1 text-[24px] font-bold text-[var(--finance-green-dark)] tabular-nums">
            {meta ? meta.won : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-400">1. sıradaki ürünler</div>
        </div>
        <div className="saas-card p-4">
          <div className="text-xs font-medium text-slate-500">Kaybedilen</div>
          <div className="mt-1 text-[24px] font-bold text-[var(--danger-red)] tabular-nums">
            {meta ? meta.lost : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-400">2. sıra ve gerisi</div>
        </div>
        <div className="saas-card p-4">
          <div className="text-xs font-medium text-slate-500">Bilinmiyor</div>
          <div className="mt-1 text-[24px] font-bold text-slate-700 tabular-nums">
            {meta ? meta.unknown : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Sıra bilgisi dönmeyenler
          </div>
        </div>
        <div className="saas-card p-4">
          <div className="text-xs font-medium text-slate-500">Son kontrol</div>
          <div className="mt-1 text-[16px] font-bold text-slate-900 tabular-nums">
            {meta?.lastCheckedAt ? formatDateTime(meta.lastCheckedAt) : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {meta?.lastCheckedAt
              ? "En son Buybox okuması"
              : "Henüz kontrol yapılmadı"}
          </div>
        </div>
      </div>

      <section className="saas-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] px-5 py-4">
          <h2 className="text-[15px] font-bold text-slate-900">
            Buybox Listesi
          </h2>
          <div
            role="tablist"
            aria-label="Buybox durumu süzgeci"
            className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1"
          >
            {FILTER_TABS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                onClick={() => selectFilter(value)}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-semibold transition-colors",
                  filter === value
                    ? "bg-white text-brand-navy shadow-xs"
                    : "text-slate-600 hover:text-slate-900",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {buybox.isError ? (
          <div className="p-5">
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {buybox.error instanceof ApiError &&
                  buybox.error.status === 403
                    ? "Buybox verilerini görüntüleme yetkiniz yok."
                    : errorMessage(buybox.error)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void buybox.refetch()}
                >
                  Yeniden dene
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        ) : buybox.isLoading ? (
          <div className="space-y-3 p-5" aria-label="Buybox verileri yükleniyor">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <Store
              className="mx-auto size-9 text-muted-foreground"
              aria-hidden
            />
            <p className="mt-3 font-medium text-brand-navy">
              {filter === "ALL"
                ? "Henüz Buybox verisi yok"
                : "Bu durumda Buybox kaydı yok"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Buybox verisi{" "}
              <Link
                href="/integrations"
                className="font-medium text-[var(--accent-orange-hover)] underline underline-offset-2"
              >
                Entegrasyonlar
              </Link>{" "}
              sayfasındaki Trendyol hesabınızdan çekilir.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ops-table">
              <thead>
                <tr>
                  <th className="text-left">Ürün &amp; SKU</th>
                  <th className="text-center">Durum</th>
                  <th className="text-right">Bizim Fiyat</th>
                  <th className="text-right">Buybox Fiyatı</th>
                  <th className="text-right">Fark</th>
                  <th className="text-right">Son Kontrol</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const diff = priceDiff(row.ourPrice, row.buyboxPrice);
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="flex items-start gap-2.5">
                          <MarketplaceBadge
                            channel={row.channel}
                            className="mt-0.5"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900">
                              {row.productName || "—"}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-400">
                              <span>{row.sku || "—"}</span>
                              <span>·</span>
                              <span>{row.barcode}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-center">
                        <div className="inline-flex flex-col items-center gap-1">
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-xs font-bold",
                              STATUS_BADGE[row.status],
                            )}
                          >
                            {BUYBOX_STATUS_LABEL[row.status]}
                            {row.order !== null ? ` (#${row.order})` : ""}
                          </span>
                          {row.hasMultipleSeller === true && (
                            <span className="text-xs text-slate-400">
                              Çoklu satıcı
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="text-right font-bold text-slate-900 tabular-nums">
                        {row.ourPrice ? formatAmount(row.ourPrice) : "—"}
                      </td>
                      <td className="text-right tabular-nums">
                        <div className="font-semibold text-slate-700">
                          {row.buyboxPrice
                            ? formatAmount(row.buyboxPrice)
                            : "—"}
                        </div>
                        {(row.secondPrice || row.thirdPrice) && (
                          <div className="text-xs text-slate-400">
                            {row.secondPrice
                              ? `2.: ${formatAmount(row.secondPrice)}`
                              : ""}
                            {row.secondPrice && row.thirdPrice ? " · " : ""}
                            {row.thirdPrice
                              ? `3.: ${formatAmount(row.thirdPrice)}`
                              : ""}
                          </div>
                        )}
                      </td>
                      <td className="text-right font-semibold tabular-nums">
                        {diff ? (
                          <span
                            className={cn(
                              diff.kurus > 0
                                ? "text-[var(--danger-red)]"
                                : diff.kurus < 0
                                  ? "text-[var(--finance-green-text)]"
                                  : "text-slate-500",
                            )}
                          >
                            {diff.sign}
                            {formatAmount(diff.amount)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="text-right text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(row.checkedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <div className="flex items-center justify-between border-t border-[var(--border-default)] px-5 py-3 text-sm">
            <span className="text-muted-foreground tabular-nums">
              {total} ürün · Sayfa {page}/{pages}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="size-9"
                disabled={page <= 1 || buybox.isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Önceki sayfa"
              >
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="size-9"
                disabled={page >= pages || buybox.isFetching}
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                aria-label="Sonraki sayfa"
              >
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
