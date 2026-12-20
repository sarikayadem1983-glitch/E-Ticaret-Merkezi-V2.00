'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import {
  COMPETITORS_KEY,
  addSnapshot,
  createCompetitor,
  fetchCompetitors,
  removeCompetitor,
  safeUrl,
  trend,
} from '@/services/competitors';

const input =
  'h-10 rounded-lg border border-[var(--border-default)] px-3 text-sm';

export default function CompetitorsPage() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: COMPETITORS_KEY,
    queryFn: fetchCompetitors,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: COMPETITORS_KEY });
  const fail = (e: unknown) => toast.error(errorMessage(e));

  const [form, setForm] = useState({ name: '', store: '', url: '' });
  const create = useMutation({
    mutationFn: () =>
      createCompetitor({
        name: form.name.trim(),
        store: form.store.trim(),
        ...(form.url.trim() ? { url: form.url.trim() } : {}),
      }),
    onSuccess: () => {
      setForm({ name: '', store: '', url: '' });
      toast.success('Rakip takibe alındı');
      void refresh();
    },
    onError: fail,
  });

  const [reading, setReading] = useState<{
    id: string;
    price: string;
    stock: string;
  } | null>(null);
  const snapshot = useMutation({
    mutationFn: (r: { id: string; price: string; stock: string }) =>
      addSnapshot(r.id, {
        ...(r.price.trim() ? { price: Number(r.price.replace(',', '.')) } : {}),
        ...(r.stock.trim() ? { stockQty: Number(r.stock) } : {}),
      }),
    onSuccess: () => {
      setReading(null);
      toast.success('Okuma kaydedildi');
      void refresh();
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: removeCompetitor,
    onSuccess: () => {
      toast.success('Rakip takipten çıkarıldı');
      void refresh();
    },
    onError: fail,
  });

  const rows = list.data ?? [];
  return (
    <div>
      <PageHeader
        title="AI Rakip Satış Takibi"
        description="Rakibin fiyat ve stok bilgisini elle gir; satış tahmini stok düşüşlerinden hesaplanır. Hiçbir pazaryerine bağlanılmaz."
      />
      <form
        className="saas-card mb-4 flex flex-wrap items-end gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <label className="text-xs font-medium">
          Rakip ürün
          <input
            required
            minLength={2}
            maxLength={120}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={`${input} mt-1 block w-56`}
          />
        </label>
        <label className="text-xs font-medium">
          Mağaza
          <input
            required
            minLength={2}
            maxLength={120}
            value={form.store}
            onChange={(e) => setForm({ ...form, store: e.target.value })}
            className={`${input} mt-1 block w-44`}
          />
        </label>
        <label className="min-w-56 flex-1 text-xs font-medium">
          Bağlantı (isteğe bağlı)
          <input
            type="url"
            maxLength={500}
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder="https://…"
            className={`${input} mt-1 block w-full`}
          />
        </label>
        <Button
          type="submit"
          disabled={create.isPending || !form.name.trim() || !form.store.trim()}
        >
          Takibe Al
        </Button>
      </form>
      <div className="saas-card overflow-x-auto">
        {list.isError ? (
          <p role="alert" className="p-4 text-sm text-[var(--danger-red-dark)]">
            {errorMessage(list.error)}
          </p>
        ) : rows.length === 0 ? (
          <p className="p-4 text-sm text-[var(--text-muted)]">
            {list.isPending
              ? 'Yükleniyor…'
              : 'Henüz takip edilen rakip yok. Yukarıdan ekleyip fiyat ve stok okumaları girin.'}
          </p>
        ) : (
          <table className="ops-table">
            <thead>
              <tr>
                <th>Rakip Ürün & Mağaza</th>
                <th>Fiyat</th>
                <th>Stok</th>
                <th>Günlük Satış</th>
                <th>Haftalık</th>
                <th>Aylık Tahmin</th>
                <th>Fiyat Değişimi</th>
                <th>Stok Hareketi</th>
                <th>Trend</th>
                <th>
                  <span className="sr-only">İşlemler</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const m = c.metrics;
                const t = trend(m);
                const link = safeUrl(c.url);
                return (
                  <tr key={c.id}>
                    <td>
                      {link ? (
                        <a
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block font-medium text-[var(--text-primary)] hover:underline"
                        >
                          {c.name}
                        </a>
                      ) : (
                        <span className="block font-medium text-[var(--text-primary)]">
                          {c.name}
                        </span>
                      )}
                      <span className="text-xs text-[var(--text-muted)]">
                        {c.store}
                      </span>
                    </td>
                    <td className="tabular-nums">
                      {m.latestPrice === null
                        ? '—'
                        : m.latestPrice.toLocaleString('tr-TR', {
                            style: 'currency',
                            currency: 'TRY',
                          })}
                    </td>
                    <td className="tabular-nums">{m.latestStock ?? '—'}</td>
                    <td className="tabular-nums">{m.salesDaily}</td>
                    <td className="tabular-nums">{m.salesWeekly}</td>
                    <td className="tabular-nums">{m.salesMonthly}</td>
                    <td
                      className={`tabular-nums ${(m.priceChangePct ?? 0) < 0 ? 'text-[var(--danger-red-dark)]' : (m.priceChangePct ?? 0) > 0 ? 'text-[var(--finance-green-dark)]' : ''}`}
                    >
                      {m.priceChangePct === null
                        ? '—'
                        : `${m.priceChangePct > 0 ? '+' : ''}${m.priceChangePct.toFixed(1)}%`}
                    </td>
                    <td className="tabular-nums">
                      {m.stockMove === null
                        ? '—'
                        : `${m.stockMove > 0 ? '+' : ''}${m.stockMove}`}
                    </td>
                    <td>
                      {t === 'up' ? (
                        <TrendingUp
                          className="size-4 text-[var(--finance-green-dark)]"
                          aria-label="Yükseliyor"
                        />
                      ) : t === 'down' ? (
                        <TrendingDown
                          className="size-4 text-[var(--danger-red-dark)]"
                          aria-label="Düşüyor"
                        />
                      ) : (
                        <Minus
                          className="size-4 text-[var(--text-muted)]"
                          aria-label="Yatay"
                        />
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      {reading?.id === c.id ? (
                        <form
                          className="flex items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            snapshot.mutate(reading);
                          }}
                        >
                          <input
                            aria-label="Fiyat (₺)"
                            inputMode="decimal"
                            placeholder="Fiyat"
                            value={reading.price}
                            onChange={(e) =>
                              setReading({ ...reading, price: e.target.value })
                            }
                            className={`${input} h-8 w-20`}
                          />
                          <input
                            aria-label="Stok adedi"
                            inputMode="numeric"
                            placeholder="Stok"
                            value={reading.stock}
                            onChange={(e) =>
                              setReading({ ...reading, stock: e.target.value })
                            }
                            className={`${input} h-8 w-16`}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={
                              snapshot.isPending ||
                              (!reading.price.trim() && !reading.stock.trim())
                            }
                          >
                            Kaydet
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setReading(null)}
                          >
                            Vazgeç
                          </Button>
                        </form>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setReading({ id: c.id, price: '', stock: '' })
                            }
                          >
                            Okuma ekle
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`${c.name} takipten çıkar`}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(c.id)}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
