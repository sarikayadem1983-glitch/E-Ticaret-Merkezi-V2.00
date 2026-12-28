'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import { formatIsoDay, formatNumberAmount } from '@/lib/money';
import {
  CATEGORY_LABEL,
  LEDGER_KEY,
  TYPE_LABEL,
  createLedgerEntry,
  fetchLedger,
  normalizeCategory,
  parseAmount,
  removeLedgerEntry,
  type LedgerCategory,
  type LedgerType,
} from '@/services/ledger';

const field =
  'h-9 w-full rounded-lg border border-[var(--border-default)] px-3 text-xs';
const tl = (n: number) => formatNumberAmount(n, 'TRY');

/** "Yeni Fatura / Gider Ekle" modalı, elle girilen kayıtlar ve iade dönen kargo bedeli toplamı. */
export function ExpenseDialog() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [desc, setDesc] = useState('');
  const [type, setType] = useState<LedgerType>('EXPENSE');
  const [category, setCategory] = useState<LedgerCategory>('GENERAL');
  const [amount, setAmount] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const list = useQuery({ queryKey: LEDGER_KEY, queryFn: fetchLedger });
  const refresh = () => qc.invalidateQueries({ queryKey: LEDGER_KEY });

  const add = useMutation({
    mutationFn: createLedgerEntry,
    onSuccess: () => {
      toast.success('Kayıt eklendi');
      setOpen(false);
      setDesc('');
      setAmount('');
      setOrderRef('');
      setCategory('GENERAL');
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: removeLedgerEntry,
    onSuccess: () => {
      toast.success('Kayıt silindi');
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const entries = list.data?.data ?? [];
  const returnTotal = list.data?.returnShippingTotal ?? 0;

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
              Kayıt bu sistemde tutulur; BizimHesap veya başka bir muhasebe
              sistemine gönderilmez.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const value = parseAmount(amount);
              if (value === null) {
                toast.error("Tutar 0'dan büyük bir sayı olmalı");
                return;
              }
              add.mutate({
                description: desc.trim(),
                type,
                category: normalizeCategory(type, category),
                amount: value,
                ...(orderRef.trim() ? { orderRef: orderRef.trim() } : {}),
              });
            }}
          >
            <label className="block text-xs font-semibold text-slate-700">
              Cari / Açıklama
              <input
                required
                minLength={2}
                maxLength={200}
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
                  onChange={(e) => {
                    const next = e.target.value as LedgerType;
                    setType(next);
                    setCategory((c) => normalizeCategory(next, c));
                  }}
                  className={`${field} mt-1`}
                >
                  <option value="EXPENSE">{TYPE_LABEL.EXPENSE}</option>
                  <option value="INCOME">{TYPE_LABEL.INCOME}</option>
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
            <label className="block text-xs font-semibold text-slate-700">
              Kategori
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as LedgerCategory)}
                className={`${field} mt-1`}
              >
                <option value="GENERAL">{CATEGORY_LABEL.GENERAL}</option>
                <option value="RETURN_SHIPPING" disabled={type === 'INCOME'}>
                  {CATEGORY_LABEL.RETURN_SHIPPING}
                </option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Sipariş no (isteğe bağlı)
              <input
                maxLength={60}
                value={orderRef}
                onChange={(e) => setOrderRef(e.target.value)}
                placeholder="Örn: TY-904821"
                className={`${field} mt-1`}
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                İptal
              </Button>
              <Button type="submit" disabled={add.isPending}>
                Kaydet
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {entries.length > 0 && (
        <div className="saas-card mt-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] px-4 py-2 text-xs">
            <span className="font-semibold text-slate-600">Elle girilen kayıtlar</span>
            <span className="text-slate-500">
              İade dönen kargo bedeli (toplam):{' '}
              <strong className="tabular-nums text-[var(--danger-red)]">
                {tl(returnTotal)}
              </strong>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="ops-table">
              <thead>
                <tr>
                  <th className="text-left">Tarih</th>
                  <th className="text-left">Açıklama</th>
                  <th className="text-center">Tür / Kategori</th>
                  <th className="text-right">Tutar</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="tabular-nums">{formatIsoDay(e.entryDate)}</td>
                    <td>
                      {e.description}
                      {e.orderRef && (
                        <span className="ml-2 font-mono text-xs text-slate-400">
                          #{e.orderRef}
                        </span>
                      )}
                    </td>
                    <td className="text-center">
                      {TYPE_LABEL[e.type]}
                      {e.category === 'RETURN_SHIPPING' && (
                        <span className="ml-1.5 rounded bg-[var(--warn-amber-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--warn-amber-text)]">
                          {CATEGORY_LABEL.RETURN_SHIPPING}
                        </span>
                      )}
                    </td>
                    <td
                      className={`text-right font-bold tabular-nums ${e.type === 'INCOME' ? 'text-[var(--finance-green-dark)]' : 'text-[var(--danger-red)]'}`}
                    >
                      {e.type === 'EXPENSE' ? '−' : ''}
                      {tl(e.amount)}
                    </td>
                    <td className="text-center">
                      <button
                        type="button"
                        aria-label="Kaydı sil"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (window.confirm('Bu kayıt silinsin mi?'))
                            remove.mutate(e.id);
                        }}
                        className="text-slate-400 hover:text-[var(--danger-red)]"
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
