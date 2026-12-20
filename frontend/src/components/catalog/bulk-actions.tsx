'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Ruler, Tag, Trash2, Wallet, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { catalogKeys } from '@/hooks/catalog';
import {
  type BulkResult,
  bulkDelete,
  bulkSetCategory,
  bulkSetDesi,
  bulkSetPrice,
  DESI,
  type PriceChange,
  toCents,
} from '@/lib/product-bulk';
import type { Category, Product } from '@/lib/types';

type Kind = 'price' | 'category' | 'desi' | 'delete';

const TITLE: Record<Kind, string> = {
  price: 'Toplu fiyat güncelle',
  category: 'Toplu kategori ata',
  desi: 'Toplu desi güncelle',
  delete: 'Seçili ürünleri sil',
};

/**
 * Toolbar shown while products are selected. Each action walks the selection one
 * product at a time through the normal catalog endpoints, so permissions and audit
 * logging are the same as for a single edit.
 */
export function BulkActions({
  selected,
  categories,
  onClear,
}: {
  selected: Product[];
  categories: Category[];
  onClear: () => void;
}) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind | null>(null);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<{ kind: Kind; result: BulkResult } | null>(null);
  const [mode, setMode] = useState<'set' | 'percent' | 'target'>('percent');
  const [value, setValue] = useState('');
  const [categoryId, setCategoryId] = useState('');

  const variantCount = selected.reduce((n, p) => n + p.variants.length, 0);

  const cents = toCents(value);
  const valid =
    kind === 'price'
      ? mode === 'set'
        ? cents !== null && cents > 0
        : mode === 'target'
          ? /^\d{1,3}(\.\d{1,2})?$/.test(value)
          : /^-?\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) !== 0
      : kind === 'desi'
        ? DESI.test(value)
        : kind === 'category' || kind === 'delete';

  const close = () => {
    if (busy) return;
    setKind(null);
    setValue('');
    setCategoryId('');
  };

  const run = async () => {
    if (!kind || !valid) return;
    const progress = (done: number, total: number) => setBusy({ done, total });
    setBusy({ done: 0, total: selected.length });
    let result: BulkResult;
    if (kind === 'price') {
      const change: PriceChange =
        mode === 'set'
          ? { mode: 'set', amount: value }
          : mode === 'target'
            ? { mode: 'target', pct: value }
            : { mode: 'percent', pct: value };
      result = await bulkSetPrice(selected, change, progress);
    } else if (kind === 'category') {
      result = await bulkSetCategory(selected, categoryId || null, progress);
    } else if (kind === 'desi') {
      result = await bulkSetDesi(selected, value, progress);
    } else {
      result = await bulkDelete(selected, progress);
    }
    setBusy(null);
    const done = kind;
    setKind(null);
    setValue('');
    setCategoryId('');
    if (result.ok > 0) {
      void qc.invalidateQueries({ queryKey: catalogKeys.products });
      onClear();
    }
    if (result.failed.length === 0) toast.success(`${result.ok} kayıt güncellendi.`);
    else setReport({ kind: done, result });
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label="Toplu ürün işlemleri"
        className="flex flex-wrap items-center gap-2 border-b bg-brand-navy px-4 py-2.5 text-white"
      >
        <span className="mr-2 text-sm font-medium">{selected.length} ürün seçili</span>
        <Button size="sm" variant="secondary" onClick={() => setKind('price')}>
          <Wallet className="size-4" aria-hidden /> Fiyat güncelle
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setKind('category')}>
          <Tag className="size-4" aria-hidden /> Kategori ata
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setKind('desi')}>
          <Ruler className="size-4" aria-hidden /> Desi güncelle
        </Button>
        <Button size="sm" variant="destructive" onClick={() => setKind('delete')}>
          <Trash2 className="size-4" aria-hidden /> Sil
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto text-white hover:bg-white/10 hover:text-white"
          onClick={onClear}
        >
          <X className="size-4" aria-hidden /> Temizle
        </Button>
      </div>

      <Dialog open={kind !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{kind && TITLE[kind]}</DialogTitle>
            <DialogDescription>
              {kind === 'delete'
                ? `${selected.length} ürün ve varyantları silinir. Bu işlem geri alınamaz.`
                : kind === 'category'
                  ? `${selected.length} ürünün kategorisi değiştirilir.`
                  : `${selected.length} ürün, ${variantCount} varyant etkilenir.`}
            </DialogDescription>
          </DialogHeader>

          {kind === 'price' && (
            <div className="space-y-3">
              <NativeSelect
                aria-label="Fiyat değişikliği türü"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as 'set' | 'percent' | 'target');
                  setValue('');
                }}
              >
                <option value="percent">Yüzde artır / azalt (liste fiyatı)</option>
                <option value="set">Yeni liste fiyatı yaz</option>
                <option value="target">Hedef kâra göre yaz (alışın %)</option>
              </NativeSelect>
              <Input
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value.trim().replace(',', '.'))}
                placeholder={
                  mode === 'set' ? 'Örn. 199.90' : mode === 'target' ? 'Örn. 25' : 'Örn. 10 veya -5'
                }
                aria-label={mode === 'set' ? 'Yeni fiyat' : 'Yüzde'}
              />
              <p className="text-sm text-muted-foreground">
                Yalnızca liste fiyatı güncellenir; pazaryerine gönderilmez. Liste fiyatı olmayan
                varyantlar yüzde değişikliğinde, alış maliyeti olmayanlar hedef kârda atlanır.
              </p>
            </div>
          )}
          {kind === 'category' && (
            <NativeSelect
              aria-label="Kategori"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Kategorisiz</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
          {kind === 'desi' && (
            <Input
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value.trim().replace(',', '.'))}
              placeholder="Örn. 2.5"
              aria-label="Desi"
            />
          )}

          <DialogFooter>
            <Button variant="outline" disabled={busy !== null} onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant={kind === 'delete' ? 'destructive' : 'brand'}
              disabled={busy !== null || !valid}
              onClick={() => void run()}
            >
              {busy ? `${busy.done}/${busy.total}` : kind === 'delete' ? 'Sil' : 'Uygula'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={report !== null} onOpenChange={(o) => !o && setReport(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{report && TITLE[report.kind]} sonucu</DialogTitle>
            <DialogDescription>
              {report?.result.ok} başarılı, {report?.result.failed.length} sorunlu.
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
            {report?.result.failed.map((f, i) => (
              <li key={i} className="rounded-md bg-red-50 px-3 py-2 text-red-800">
                <span className="font-medium">{f.label}:</span> {f.message}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={() => setReport(null)}>Tamam</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
