"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/hooks/queries";
import {
  WAITING_QUESTIONS_KEY,
  fetchWaitingQuestionCount,
} from "@/services/channel-questions";

/** Zil: "Kritik Operasyon Alarmları" açılır paneli. */
export function AlertBell({ unread }: { unread: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const session = useSession();
  const perms = session.data?.user.permissions ?? [];
  const canReadQuestions =
    !!session.data?.user &&
    (perms.includes("*") || perms.includes("orders:read"));
  const qa = useQuery({
    queryKey: WAITING_QUESTIONS_KEY,
    queryFn: fetchWaitingQuestionCount,
    enabled: canReadQuestions,
    retry: false,
    refetchInterval: 60_000,
  });
  const pending = qa.isError ? 0 : Math.max(0, qa.data ?? 0);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") setOpen(false);
      } else if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Bildirimler"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative grid size-11 place-items-center rounded-lg border border-[var(--border-default)] bg-white text-[var(--text-body)] hover:bg-[var(--bg-canvas)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
      >
        <Bell className="size-4" aria-hidden />
        {unread && (
          <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-[var(--danger-red)] px-1 text-center text-xs font-bold text-white tabular-nums">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[var(--border-default)] bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-[var(--border-table)] bg-[var(--bg-canvas)] pl-3">
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              Kritik Operasyon Alarmları
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-11 px-3 text-sm font-medium text-[var(--text-body)] hover:text-[#c2410c]"
            >
              Kapat
            </button>
          </div>
          <Link
            href="/dashboard"
            onClick={() => setOpen(false)}
            className="block border-b border-[var(--border-table)] px-3 py-2.5 text-sm hover:bg-[var(--accent-orange-soft)]"
          >
            <div className="font-semibold text-[#b91c1c]">
              SLA &amp; Zarar Uyarıları
            </div>
            <div className="text-slate-600">
              İstisna kuyruğunda müdahale bekleyen siparişler.
            </div>
          </Link>
          {pending > 0 && (
            <Link
              href="/qa-reviews"
              onClick={() => setOpen(false)}
              className="block border-b border-[var(--border-table)] px-3 py-2.5 text-sm hover:bg-[var(--accent-orange-soft)]"
            >
              <div className="font-semibold text-[#9a3412]">
                {pending} Bekleyen Müşteri Sorusu
              </div>
              <div className="text-slate-600">
                Yanıt bekleyen müşteri sorularını görüntüleyin.
              </div>
            </Link>
          )}
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center justify-center text-sm font-semibold text-[#c2410c] hover:bg-[var(--accent-orange-soft)]"
          >
            Tüm bildirimler
          </Link>
        </div>
      )}
    </div>
  );
}
