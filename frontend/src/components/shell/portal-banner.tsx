"use client";

import { useCompany, useSelectCompany, useSession } from "@/hooks/queries";

/** Tek firma seçiliyken görünen "Aktif Çalışma Portalı" bağlam çubuğu. */
export function PortalBanner() {
  const session = useSession();
  const selectedId = session.data?.selectedCompanyId ?? null;
  const company = useCompany(selectedId ?? "");
  const select = useSelectCompany();
  if (!selectedId) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-orange-200 bg-[var(--accent-orange-soft)] px-6 py-1.5 text-xs font-medium text-[var(--accent-orange-hover)]">
      <span>
        Aktif Çalışma Portalı:{" "}
        <strong>{company.data?.legalName ?? "Yükleniyor…"}</strong> — Tüm KPI ve
        listeler bu firma bağlamında filtrelenmektedir.
      </span>
      <button
        type="button"
        className="font-semibold underline"
        onClick={() => select.mutate(null)}
      >
        Tümüne Dön
      </button>
    </div>
  );
}
