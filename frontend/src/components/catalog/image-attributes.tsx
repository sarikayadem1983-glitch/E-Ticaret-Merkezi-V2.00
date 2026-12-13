'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { bff, errorMessage } from '@/lib/api';
import {
  applyBody,
  type AttributeDraft,
  draftFrom,
  type ImageAttributes,
} from '@/lib/image-attributes';
import type { Product } from '@/lib/types';

const percent = (n: number) => `%${Math.round(n * 100)}`;

/** AIU-02: suggests colour, material and category from the main image; nothing changes until applied. */
export function ImageAttributesCard({ product }: { product: Product }) {
  const client = useQueryClient();
  const base = `companies/${product.companyId}/ai-upload/image-attributes`;
  const [draft, setDraft] = useState<AttributeDraft | null>(null);
  const extract = useMutation({
    mutationFn: () =>
      bff<{ data: ImageAttributes }>(`${base}/extract`, {
        method: 'POST',
        body: { productId: product.id },
      }),
    onSuccess: (res) => setDraft(draftFrom(res.data)),
  });
  const apply = useMutation({
    mutationFn: (body: object) => bff(`${base}/apply`, { method: 'POST', body }),
    onSuccess: () => {
      setDraft(null);
      toast.success('Ürün güncellendi');
      client.invalidateQueries();
    },
  });
  const result = extract.data?.data;
  const body = draft ? applyBody(product.id, draft) : null;
  const error = extract.error ?? apply.error;

  const row = (key: 'color' | 'material', label: string) =>
    draft &&
    result && (
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-10 w-32 items-center gap-2 text-sm">
          <Checkbox
            checked={draft[key].use}
            onCheckedChange={(v) => setDraft({ ...draft, [key]: { ...draft[key], use: v === true } })}
          />
          {label}
        </label>
        <Input
          className="max-w-xs flex-1"
          aria-label={label}
          maxLength={80}
          value={draft[key].value}
          onChange={(e) => setDraft({ ...draft, [key]: { ...draft[key], value: e.target.value } })}
        />
        <span className="text-xs text-muted-foreground">
          güven {percent(result[key].confidence)}
          {result[key].lowConfidence && ' · kontrol edin'}
        </span>
      </div>
    );

  return (
    <section aria-labelledby="ai-attributes-title" className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="ai-attributes-title" className="text-sm font-semibold">
            Görselden özellik önerisi
          </h2>
          <p className="text-xs text-muted-foreground">
            Ana görsele bakılır. Onaylamadan üründe hiçbir şey değişmez.
          </p>
        </div>
        <Button variant="outline" disabled={extract.isPending} onClick={() => extract.mutate()}>
          {extract.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          Öneri al
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}
      {draft && result && (
        <>
          {result.warnings.map((w) => (
            <p key={w} className="text-xs text-muted-foreground">
              {w}
            </p>
          ))}
          {row('color', 'Renk')}
          {row('material', 'Materyal')}
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <Checkbox
              checked={draft.useCategory}
              disabled={!draft.categoryId}
              onCheckedChange={(v) => setDraft({ ...draft, useCategory: v === true })}
            />
            Kategori: {result.category.suggestedName ?? 'öneri yok'}
            {result.category.suggestedName && !draft.categoryId && ' (eşleşen kategori yok)'}
          </label>
          <p className="text-xs text-muted-foreground">
            Renk ve materyal açıklamanın sonuna “Özellikler” satırı olarak eklenir.
          </p>
          <Button variant="brand" disabled={!body || apply.isPending} onClick={() => body && apply.mutate(body)}>
            Seçilenleri ürüne uygula
          </Button>
        </>
      )}
    </section>
  );
}
