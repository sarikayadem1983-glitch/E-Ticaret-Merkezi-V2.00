"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  MessageSquareText,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MarketplaceBadge } from "@/components/marketplace-badge";
import { PageHeader } from "@/components/page-header";
import { AnswerForm } from "@/components/questions/answer-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/queries";
import { useCompanyFilter } from "@/hooks/use-company-filter";
import { ApiError, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/orders";
import { cn } from "@/lib/utils";
import {
  CHANNEL_QUESTIONS_KEY,
  QUESTION_STATUS_LABEL,
  fetchChannelQuestions,
  safeTrendyolUrl,
  totalPages,
  type ChannelQuestionStatus,
} from "@/services/channel-questions";

const PER_PAGE = 20;

type QuestionFilter = "WAITING" | "ALL";

const STATUS_BADGE: Record<ChannelQuestionStatus, string> = {
  WAITING: "bg-[var(--warn-amber-soft)] text-[var(--warn-amber-text)]",
  ANSWERED: "bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]",
  REPORTED: "bg-slate-100 text-slate-700",
  REJECTED: "bg-[var(--danger-red-soft)] text-[var(--danger-red)]",
  UNANSWERED: "bg-slate-100 text-slate-600",
};

export default function QaReviewsPage() {
  const { companyId } = useCompanyFilter();
  const session = useSession();
  const perms = session.data?.user.permissions ?? [];
  const canAnswer =
    perms.includes("*") ||
    (perms.includes("channels:manage") && perms.includes("orders:write"));
  const [filter, setFilter] = useState<QuestionFilter>("WAITING");
  const [page, setPage] = useState(1);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPage(1);
  }

  const questions = useQuery({
    queryKey: [...CHANNEL_QUESTIONS_KEY, companyId, filter, page, PER_PAGE],
    queryFn: () =>
      fetchChannelQuestions({
        companyId: companyId || undefined,
        status: filter === "WAITING" ? "WAITING" : undefined,
        page,
        perPage: PER_PAGE,
      }),
    placeholderData: keepPreviousData,
  });

  const rows = questions.data?.data ?? [];
  const meta = questions.data?.meta;
  const total = meta?.total ?? 0;
  const waiting = meta?.waiting ?? 0;
  const pages = totalPages(total, meta?.per_page ?? PER_PAGE);
  // A pull can shrink the list while a later page is open.
  if (meta && !questions.isPlaceholderData && page > pages) setPage(pages);

  const selectFilter = (next: QuestionFilter) => {
    setFilter(next);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Müşteri Soru-Cevap & Yorumlar"
        description="Pazaryerlerinden çekilen müşteri sorularını takip edin."
      />

      <Alert>
        <Info className="size-4" aria-hidden />
        <AlertDescription>
          Trendyol yanıtları yayından önce denetler. Yasaklı kelime bulursa soru
          yeniden bekleyenlere döner.
        </AlertDescription>
      </Alert>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="saas-card flex flex-col lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] px-5 py-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-bold text-slate-900">
                Müşteri Soruları
              </h2>
              {meta && waiting > 0 && (
                <span className="rounded-md bg-[var(--warn-amber-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--warn-amber-text)] tabular-nums">
                  {waiting} bekliyor
                </span>
              )}
            </div>
            <div
              role="tablist"
              aria-label="Soru durumu süzgeci"
              className="flex gap-1 rounded-lg bg-muted p-1"
            >
              {(
                [
                  ["WAITING", "Bekleyenler"],
                  ["ALL", "Tümü"],
                ] as const
              ).map(([value, label]) => (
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

          <div className="flex-1 space-y-3 p-5">
            {questions.isError ? (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    {questions.error instanceof ApiError &&
                    questions.error.status === 403
                      ? "Müşteri sorularını görüntüleme yetkiniz yok."
                      : errorMessage(questions.error)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void questions.refetch()}
                  >
                    Yeniden dene
                  </Button>
                </AlertDescription>
              </Alert>
            ) : questions.isLoading ? (
              <div className="space-y-3" aria-label="Sorular yükleniyor">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-28 w-full rounded-xl" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <MessageSquareText
                  className="mx-auto size-9 text-muted-foreground"
                  aria-hidden
                />
                <p className="mt-3 font-medium text-brand-navy">
                  {filter === "WAITING"
                    ? "Yanıt bekleyen soru yok"
                    : "Henüz çekilmiş müşteri sorusu yok"}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Müşteri soruları{" "}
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
              rows.map((q) => {
                const productUrl = safeTrendyolUrl(q.productUrl);
                return (
                  <article
                    key={q.id}
                    className="space-y-2.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <MarketplaceBadge channel={q.channel} showName />
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-semibold",
                            STATUS_BADGE[q.status],
                          )}
                        >
                          {QUESTION_STATUS_LABEL[q.status]}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(q.askedAt)}
                      </span>
                    </div>

                    {(q.productName || q.productRef) && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {q.productName && (
                          <span className="font-medium text-slate-700">
                            {q.productName}
                          </span>
                        )}
                        {q.productRef && (
                          <span className="font-mono text-xs">
                            {q.productRef}
                          </span>
                        )}
                      </div>
                    )}

                    <p className="text-sm font-medium whitespace-pre-wrap text-slate-900">
                      {q.question}
                    </p>

                    {q.answer && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-slate-700">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--finance-green-text)]">
                            Verilen yanıt
                          </span>
                          {q.answeredAt && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatDateTime(q.answeredAt)}
                            </span>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap">{q.answer}</p>
                      </div>
                    )}

                    {productUrl && (
                      <div className="pt-0.5">
                        <a
                          href={productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-orange-hover)] hover:underline"
                        >
                          Trendyol&apos;da aç
                          <ExternalLink className="size-3.5" aria-hidden />
                        </a>
                      </div>
                    )}

                    {canAnswer &&
                      q.channel === "trendyol" &&
                      q.status === "WAITING" && <AnswerForm question={q} />}
                  </article>
                );
              })
            )}
          </div>

          {total > 0 && (
            <div className="flex items-center justify-between border-t border-[var(--border-default)] px-5 py-3 text-sm">
              <span className="text-muted-foreground tabular-nums">
                {total} soru · Sayfa {page}/{pages}
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="size-9"
                  disabled={page <= 1 || questions.isFetching}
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
                  disabled={page >= pages || questions.isFetching}
                  onClick={() => setPage((p) => Math.min(pages, p + 1))}
                  aria-label="Sonraki sayfa"
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          )}
        </section>

        <section className="saas-card h-fit space-y-3 p-5">
          <h2 className="text-[15px] font-bold text-slate-900">
            Ürün Yorumları
          </h2>
          <p className="text-sm text-muted-foreground">
            Trendyol satıcı API dokümanında yorum uç noktası bulunmadığı için
            yorumlar gösterilemiyor.
          </p>
        </section>
      </div>
    </div>
  );
}
