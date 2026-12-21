"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MarketplaceBadge } from "@/components/marketplace-badge";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import {
  QA_KEY,
  answerQuestion,
  fetchNegativeReviews,
  fetchQuestions,
} from "@/services/storefront";

export default function QaReviewsPage() {
  const qc = useQueryClient();
  const questions = useQuery({ queryKey: QA_KEY, queryFn: fetchQuestions });
  const reviews = useQuery({
    queryKey: ["storefront", "reviews"],
    queryFn: fetchNegativeReviews,
  });
  const answer = useMutation({
    mutationFn: answerQuestion,
    onSuccess: () => {
      toast.success("Müşteri sorusu AI önerisiyle yanıtlandı!");
      void qc.invalidateQueries({ queryKey: QA_KEY });
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Müşteri Soru-Cevap & Yorum Alarmları"
        description="Müşteri sorularını AI önerisiyle tek tıkla yanıtlayın, 1-2 yıldızlı yorumlara anında müdahale edin."
      />
      <p className="rounded-lg bg-[var(--ai-indigo-soft)] px-3 py-2 text-xs text-[var(--ai-indigo-text)]">
        Örnek veri: soru ve yorum akışı Faz 2&apos;de pazaryeri API&apos;lerine
        bağlanacak.
      </p>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="saas-card space-y-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-slate-900">
              Bekleyen Müşteri Soruları
            </h2>
            <span className="rounded bg-[var(--accent-orange-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-orange)]">
              Canlı
            </span>
          </div>
          {(questions.data ?? []).map((q) => (
            <div
              key={q.id}
              className="space-y-2 rounded-xl border border-[var(--border-default)] bg-slate-50 p-3.5"
            >
              <div className="flex items-center justify-between">
                <MarketplaceBadge code={q.mp} showName />
                <span className="font-mono text-[11px] text-slate-400">
                  {q.sku}
                </span>
              </div>
              <div className="text-[13px] font-semibold text-slate-900">
                &ldquo;{q.q}&rdquo;
              </div>
              <div className="rounded-lg border border-indigo-100 bg-[var(--ai-indigo-soft)] p-2.5 text-xs text-slate-700">
                <strong className="text-[var(--ai-indigo-text)]">
                  AI Önerisi:
                </strong>{" "}
                {q.ai}
              </div>
              {q.answered ? (
                <span className="inline-block text-xs font-bold text-[var(--finance-green-text)]">
                  Yanıtlandı ✓
                </span>
              ) : (
                <button
                  type="button"
                  disabled={answer.isPending}
                  onClick={() => answer.mutate(q.id)}
                  className="h-8 rounded-lg bg-[var(--accent-orange)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-orange-hover)]"
                >
                  AI Önerisiyle Tek Tıkla Yanıtla
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="saas-card space-y-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-slate-900">
              Olumsuz Yorum Alarmları (1-2 ★)
            </h2>
            <span className="rounded bg-[var(--danger-red-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--danger-red)]">
              İtibar Koruması
            </span>
          </div>
          {(reviews.data ?? []).map((r) => (
            <div
              key={r.id}
              className={cn(
                "space-y-2 rounded-xl border p-3.5 text-[13px]",
                r.tone === "red"
                  ? "border-red-200 bg-[var(--danger-red-soft)]"
                  : "border-amber-200 bg-amber-50",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  ★ {r.stars.toFixed(1)} • {r.mpName} • {r.sku}
                </span>
                <span
                  className={cn(
                    "rounded px-2 py-0.5 text-[10.5px] font-bold text-white",
                    r.tone === "red"
                      ? "bg-[var(--danger-red)]"
                      : "bg-[var(--warn-amber)]",
                  )}
                >
                  Kök Neden: {r.cause}
                </span>
              </div>
              <p className="text-slate-700">&ldquo;{r.text}&rdquo;</p>
              <button
                type="button"
                onClick={() => toast.success(r.actionDone)}
                className={cn(
                  "h-8 rounded-lg px-3 text-xs font-semibold text-white",
                  r.tone === "red"
                    ? "bg-slate-900"
                    : "bg-[var(--accent-orange)]",
                )}
              >
                {r.actionLabel}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
