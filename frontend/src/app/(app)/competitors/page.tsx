'use client';

import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { COMPETITORS, trend } from '@/services/ops';

export default function CompetitorsPage() {
  const [url, setUrl] = useState('');
  return (
    <div>
      <PageHeader
        title="AI Rakip Satış Takibi"
        description="Rakip ürün bağlantısını yapıştır, satış hızını izle."
      />
      <p className="mb-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
        Önizleme: tablo örnek veridir; gerçek rakip takibi sonraki aşamada
        bağlanacak.
      </p>
      <form
        className="saas-card mb-4 flex flex-wrap gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim())
            toast.info('Önizleme: takip kaydı henüz oluşturulmuyor.');
          setUrl('');
        }}
      >
        <label className="sr-only" htmlFor="comp-url">
          Rakip ürün bağlantısı
        </label>
        <input
          id="comp-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Rakip ürün bağlantısını yapıştır"
          className="h-10 min-w-64 flex-1 rounded-lg border border-[var(--border-default)] px-3 text-sm"
        />
        <Button type="submit" disabled={!url.trim()}>
          Takibe Al
        </Button>
      </form>
      <div className="saas-card overflow-x-auto">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Rakip Ürün & Mağaza</th>
              <th>Günlük Satış</th>
              <th>Haftalık</th>
              <th>Aylık Tahmin</th>
              <th>Fiyat Değişimi</th>
              <th>Stok Hareketi</th>
              <th>Trend</th>
            </tr>
          </thead>
          <tbody>
            {COMPETITORS.map((c) => {
              const t = trend(c);
              return (
                <tr key={c.id}>
                  <td>
                    <span className="block font-medium text-[var(--text-primary)]">
                      {c.name}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {c.store}
                    </span>
                  </td>
                  <td className="tabular-nums">{c.daily}</td>
                  <td className="tabular-nums">{c.weekly}</td>
                  <td className="tabular-nums">{c.monthly}</td>
                  <td
                    className={`tabular-nums ${c.priceChange < 0 ? 'text-[var(--danger-red-dark)]' : c.priceChange > 0 ? 'text-[var(--finance-green-dark)]' : ''}`}
                  >
                    {c.priceChange > 0 ? '+' : ''}
                    {c.priceChange.toFixed(1)}%
                  </td>
                  <td className="tabular-nums">
                    {c.stockMove > 0 ? '+' : ''}
                    {c.stockMove}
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
