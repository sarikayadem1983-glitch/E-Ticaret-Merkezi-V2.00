"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api";
import {
  LEDGER_KEY,
  addLedgerEntry,
  fetchLedger,
  type LedgerType,
} from "@/services/ledger";

const field =
  "h-9 w-full rounded-lg border border-[var(--border-default)] px-3 text-[13px]";
const tl = (n: number) =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(
    n,
  );

/** "Yeni Fatura / Gider Ekle" modalı ve son elle kayıtlar (örnek veri). */
export function ExpenseDialog() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [desc, setDesc] = useState("");
  const [type, setType] = useState<LedgerType>("Gider");
  const [amount, setAmount] = useState("");
  const list = useQuery({ queryKey: LEDGER_KEY, queryFn: fetchLedger });
  const add = useMutation({
    mutationFn: addLedgerEntry,
    onSuccess: () => {
      toast.success("Kayıt eklendi (örnek: muhasebeye gönderilmedi)");
      setOpen(false);
      setDesc("");
      setAmount("");
      void qc.invalidateQueries({ queryKey: LEDGER_KEY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button className="bg-[var(--accent-orange)] hover:bg-[var(--accent-orange-hover)]">
            <Plus className="size-4" aria-hidden />
            Yeni Fatura / Gider Ekle
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Yeni Fatura / Gider Kaydı</DialogTitle>
            <DialogDescription>
              Örnek veri: kayıt yalnız bu oturumda tutulur, Faz 2&apos;de
              muhasebe entegrasyonuna bağlanacak.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate({
                desc,
                type,
                amount: Number(amount.replace(",", ".")),
              });
            }}
          >
            <label className="block text-xs font-semibold text-slate-700">
              Cari / Açıklama
              <input
                required
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Örn: Koli & Ambalaj Tedarik Faturası"
                className={`${field} mt-1`}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-slate-700">
                Tür
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as LedgerType)}
                  className={`${field} mt-1`}
                >
                  <option value="Gider">Gider</option>
                  <option value="Gelir">Gelir</option>
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Tutar (₺)
                <input
                  required
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="2500"
                  className={`${field} mt-1 tabular-nums`}
                />
              </label>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                İptal
              </Button>
              <Button type="submit" disabled={add.isPending}>
                Kaydet
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {(list.data?.length ?? 0) > 0 && (
        <div className="saas-card mt-4 overflow-hidden">
          <div className="border-b border-[var(--border-default)] px-4 py-2 text-xs font-semibold text-slate-600">
            Elle girilen kayıtlar (örnek)
          </div>
          <table className="ops-table">
            <tbody>
              {list.data!.map((e) => (
                <tr key={e.id}>
                  <td className="tabular-nums">{e.date}</td>
                  <td>{e.desc}</td>
                  <td className="text-center">{e.type}</td>
                  <td
                    className={`text-right font-bold tabular-nums ${e.type === "Gelir" ? "text-[var(--finance-green-dark)]" : "text-[var(--danger-red)]"}`}
                  >
                    {e.type === "Gider" ? "−" : ""}
                    {tl(e.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
