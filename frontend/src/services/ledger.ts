/**
 * Ön Muhasebe: elle gelir/gider kaydı. Faz 2'de BizimHesap/muhasebe API'sine bağlanacak.
 * Şimdilik MOCK: kayıtlar yalnız bellekte tutulur, hiçbir muhasebe sistemine gönderilmez.
 */
export type LedgerType = "Gider" | "Gelir";
export interface LedgerEntry {
  id: number;
  date: string;
  desc: string;
  type: LedgerType;
  amount: number;
}

export const LEDGER_KEY = ["ledger", "manual"] as const;
let entries: LedgerEntry[] = [];
let seq = 1;

/** Boş açıklamayı ve geçersiz tutarı reddeder; geçerliyse temiz değerleri döndürür. */
export function validateEntry(desc: string, amount: number) {
  const d = desc.trim();
  if (!d) return { ok: false as const, error: "Açıklama gerekli" };
  if (!Number.isFinite(amount) || amount <= 0)
    return { ok: false as const, error: "Tutar 0'dan büyük olmalı" };
  return { ok: true as const, desc: d, amount: Math.round(amount * 100) / 100 };
}

export async function fetchLedger(): Promise<LedgerEntry[]> {
  return entries.map((e) => ({ ...e }));
}

export async function addLedgerEntry(input: {
  desc: string;
  type: LedgerType;
  amount: number;
}): Promise<LedgerEntry> {
  const v = validateEntry(input.desc, input.amount);
  if (!v.ok) throw new Error(v.error);
  const e: LedgerEntry = {
    id: seq++,
    date: new Date().toISOString().slice(0, 10),
    desc: v.desc,
    type: input.type,
    amount: v.amount,
  };
  entries = [e, ...entries];
  return { ...e };
}
