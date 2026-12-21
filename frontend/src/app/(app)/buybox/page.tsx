"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import {
  BUYBOX_KEY,
  fetchBuybox,
  fetchStoreHealth,
  toggleBuyboxGuard,
  type BuyboxStatus,
} from "@/services/storefront";

const tl = (n: number) =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0,
  }).format(n);
const pct = (n: number) =>
  `%${n.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

const STATUS: Record<BuyboxStatus, string> = {
  Kazanan: "bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]",
  Kaybedildi: "bg-[var(--danger-red-soft)] text-[var(--danger-red)]",
  Riskli: "bg-amber-50 text-amber-700",
};

export default function BuyboxPage() {
  const qc = useQueryClient();
  const health = useQuery({
    queryKey: ["storefront", "health"],
    queryFn: fetchStoreHealth,
  });
  const rows = useQuery({ queryKey: BUYBOX_KEY, queryFn: fetchBuybox });
  const toggle = useMutation({
    mutationFn: toggleBuyboxGuard,
    onSuccess: () => qc.invalidateQueries({ queryKey: BUYBOX_KEY }),
  });
  const h = health.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="AI Mağaza Sağlığı & Buybox Koruması"
        description="Taban fiyat (Min-Max) korumasıyla zararına düşmeden otomatik Buybox kazanımı."
      />
      <p className="rounded-lg bg-[var(--ai-indigo-soft)] px-3 py-2 text-xs text-[var(--ai-indigo-text)]">
        Örnek veri: Buybox ve mağaza sağlığı verisi Faz 2&apos;de pazaryeri
        API&apos;lerine bağlanacak.
      </p>
      {h && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="saas-card border-l-[3px] border-l-[var(--ai-indigo)] p-4">
            <div className="text-xs font-semibold text-[var(--ai-indigo-text)]">
              AI Mağaza Sağlık Skoru
            </div>
            <div className="mt-1 text-[26px] font-bold tabular-nums text-slate-900">
              {h.score}{" "}
              <span className="text-[13px] font-normal text-slate-400">
                / 100
              </span>
            </div>
            <div className="mt-1 text-xs font-medium text-[var(--finance-green-text)]">
              Sektör ortalamasının %{h.benchmarkDelta} üstünde
            </div>
          </div>
          <div className="saas-card p-4">
            <div className="text-xs text-slate-500">SEO &amp; Görsel Puanı</div>
            <div className="mt-1 text-[22px] font-bold tabular-nums text-slate-900">
              {pct(h.seoImage)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Beyaz zemin &amp; başlık uyumu
            </div>
          </div>
          <div className="saas-card p-4">
            <div className="text-xs text-slate-500">Kargo Hızı (SLA)</div>
            <div className="mt-1 text-[22px] font-bold tabular-nums text-[var(--finance-green-dark)]">
              {pct(h.slaRate)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Ort. kargolama: {h.avgShipHours} saat
            </div>
          </div>
          <div className="saas-card p-4">
            <div className="text-xs text-slate-500">Genel İade Oranı</div>
            <div className="mt-1 text-[22px] font-bold tabular-nums text-slate-900">
              {pct(h.returnRate)}
            </div>
            <div className="mt-1 text-xs text-[var(--finance-green-text)]">
              Hedef &lt; %5,0 altında
            </div>
          </div>
        </div>
      )}
      <div className="saas-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ops-table">
            <thead>
              <tr>
                <th className="text-left">Ürün &amp; SKU</th>
                <th className="text-center">Durum</th>
                <th className="text-center">Bizim Fiyat</th>
                <th className="text-center">Rakip Fiyatı</th>
                <th className="text-center">Taban / Tavan (Min-Max)</th>
                <th className="text-center">Oto. Buybox Koruması</th>
              </tr>
            </thead>
            <tbody>
              {(rows.data ?? []).map((b) => (
                <tr key={b.sku}>
                  <td>
                    <div className="font-bold text-slate-900">{b.name}</div>
                    <div className="font-mono text-xs text-slate-400">
                      {b.sku}
                    </div>
                  </td>
                  <td className="text-center">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-bold",
                        STATUS[b.status],
                      )}
                    >
                      {b.status}
                    </span>
                  </td>
                  <td className="text-center font-bold tabular-nums text-slate-900">
                    {tl(b.our)}
                  </td>
                  <td className="text-center font-semibold tabular-nums text-slate-600">
                    {tl(b.comp)}
                  </td>
                  <td className="text-center text-xs tabular-nums text-slate-500">
                    {tl(b.min)} – {tl(b.max)}
                  </td>
                  <td className="text-center">
                    <button
                      type="button"
                      aria-pressed={b.guard}
                      onClick={() =>
                        toggle.mutate(b.sku, {
                          onSuccess: () =>
                            toast.success(
                              b.guard
                                ? "Buybox koruması kapatıldı"
                                : "Buybox koruması açıldı",
                            ),
                        })
                      }
                      className={cn(
                        "rounded-lg px-3 py-1 text-xs font-semibold",
                        b.guard
                          ? "bg-[var(--finance-green-soft)] text-[var(--finance-green-text)]"
                          : "bg-slate-100 text-slate-500",
                      )}
                    >
                      {b.guard ? "Aktif ✓" : "Pasif"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
