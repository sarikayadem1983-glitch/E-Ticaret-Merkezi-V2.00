'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAttributes } from '@/hooks/catalog';
import { useChannelAccounts } from '@/hooks/queries';
import { bff, errorMessage } from '@/lib/api';
import { type ChannelAttribute, type Readiness, valueEntries } from '@/lib/trendyol-listing';

const SELECT = 'h-10 w-full rounded-md border bg-background px-2 text-sm';

/**
 * INT-TY-01b-2: what a product still needs before it can be listed on Trendyol,
 * the forms to fill it in, and the confirmed "create on Trendyol" action.
 */
export function TrendyolListingCard({
  companyId,
  productId,
  categoryId,
  canManage,
}: {
  companyId: string;
  productId: string;
  categoryId: string | null;
  canManage: boolean;
}) {
  const accounts = useChannelAccounts(companyId);
  const account = accounts.data?.find((a) => a.channel === 'trendyol' && a.isActive);
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);

  const readiness = useQuery({
    queryKey: ['trendyol-listing', productId, categoryId],
    queryFn: () => bff<{ data: Readiness }>(`products/${productId}/channel-readiness/trendyol`),
    select: (r) => r.data,
    enabled: Boolean(account),
  });
  const category = readiness.data?.channelCategory ?? null;
  const attributes = useQuery({
    queryKey: ['trendyol-listing', 'attributes', category?.externalId],
    queryFn: () =>
      bff<{ data: { attributes: ChannelAttribute[] } }>(
        `channel-categories/trendyol/${category!.externalId}/attributes`,
      ),
    select: (r) => r.data.attributes,
    enabled: Boolean(category),
  });
  const found = useQuery({
    queryKey: ['trendyol-listing', 'categories', search],
    queryFn: () =>
      bff<{ data: { externalId: string; name: string; isLeaf: boolean }[] }>(
        `channel-categories/trendyol?search=${encodeURIComponent(search.trim())}`,
      ),
    select: (r) => r.data.filter((c) => c.isLeaf),
    enabled: search.trim().length >= 2,
  });
  const local = useAttributes();

  const act = useMutation({
    mutationFn: (input: { path: string; method: 'POST' | 'PUT'; body?: unknown; done: string }) =>
      bff(input.path, { method: input.method, body: input.body }),
    onSuccess: async (_, input) => {
      toast.success(input.done);
      await client.invalidateQueries({ queryKey: ['trendyol-listing'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!account) return null;
  const pulls = `companies/${companyId}/channel-accounts/${account.id}/trendyol`;
  const state = readiness.data;
  const productLevel = (attributes.data ?? []).filter((a) => !a.variesByVariant);
  const variantLevel = (attributes.data ?? []).filter((a) => a.variesByVariant);
  const current = (a: ChannelAttribute) => {
    const saved = state?.values.find((v) => v.channelAttributeId === a.id);
    return draft[a.id] ?? saved?.valueExternalId ?? saved?.value ?? '';
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Trendyol listeleme hazırlığı</CardTitle>
        <CardDescription>
          {"Kategori ve özellik eşleştirmesi. Ürün yalnızca onaylarsanız Trendyol'a gönderilir."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {readiness.isError && (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(readiness.error)}</AlertDescription>
          </Alert>
        )}
        {state && (
          <ul className="list-inside list-disc text-sm text-muted-foreground" aria-label="Eksikler">
            {state.ready && <li>Eksik yok: ürün listelemeye hazır.</li>}
            {state.missing.map((m, i) => (
              <li key={i}>{m.message}</li>
            ))}
          </ul>
        )}

        {canManage && state?.ready && (
          <div className="space-y-2">
            {!confirming ? (
              <Button className="h-10" onClick={() => setConfirming(true)}>
                {"Trendyol'da oluştur"}
              </Button>
            ) : (
              <>
                <p className="text-sm">
                  {
                    "Bu ürün Trendyol mağazanızda gerçekten oluşturulacak (satış fiyatı ve satılabilir stokla). Onaylıyor musunuz?"
                  }
                </p>
                <div className="flex gap-2">
                  <Button
                    className="h-10"
                    disabled={act.isPending}
                    onClick={() => {
                      setConfirming(false);
                      act.mutate({
                        path: `${pulls}/products-create`,
                        method: 'POST',
                        body: { productIds: [productId] },
                        done: 'Gönderim başlatıldı; sonucu Entegrasyonlar sayfasındaki işlerden izleyin. Trendyol onayından sonra ürün çekme ile bağlayın.',
                      });
                    }}
                  >
                    Evet, oluştur
                  </Button>
                  <Button variant="outline" className="h-10" onClick={() => setConfirming(false)}>
                    Vazgeç
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {categoryId && (
          <div className="space-y-2">
            <p className="text-sm">
              Trendyol kategorisi: <strong>{category?.name ?? 'seçilmedi'}</strong>
            </p>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className="h-10" onClick={() => setPicking(!picking)}>
                  Kategori seç
                </Button>
                <Button
                  variant="outline"
                  className="h-10"
                  disabled={act.isPending}
                  onClick={() =>
                    act.mutate({
                      path: `${pulls}/categories-pull`,
                      method: 'POST',
                      done: 'Kategori ağacı çekiliyor; birkaç saniye sonra arayın.',
                    })
                  }
                >
                  {"Kategori ağacını Trendyol'dan çek"}
                </Button>
                {category && (
                  <Button
                    variant="outline"
                    className="h-10"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({
                        path: `${pulls}/category-attributes-pull`,
                        method: 'POST',
                        body: { externalId: category.externalId },
                        done: 'Özellikler çekiliyor; birkaç saniye sonra sayfayı yenileyin.',
                      })
                    }
                  >
                    Özellikleri çek
                  </Button>
                )}
              </div>
            )}
            {picking && (
              <div className="space-y-2">
                <Input
                  aria-label="Trendyol kategorisi ara"
                  placeholder="En az 2 harf yazın"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <ul className="max-h-48 overflow-y-auto">
                  {found.data?.map((c) => (
                    <li key={c.externalId}>
                      <Button
                        variant="ghost"
                        className="h-10 w-full justify-start"
                        onClick={() => {
                          setPicking(false);
                          act.mutate({
                            path: `categories/${categoryId}/channel-mappings/trendyol`,
                            method: 'PUT',
                            body: { channelCategoryExternalId: c.externalId },
                            done: 'Kategori eşlendi.',
                          });
                        }}
                      >
                        {c.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {canManage &&
          variantLevel.map((a) => (
            <label key={a.id} className="block text-sm">
              {`${a.name}${a.required ? ' *' : ''} (varyant özelliği)`}
              <select
                className={SELECT}
                value={a.mappedAttributeId ?? ''}
                onChange={(e) =>
                  e.target.value &&
                  act.mutate({
                    path: `channel-attributes/${a.id}/mapping`,
                    method: 'PUT',
                    body: { attributeId: e.target.value },
                    done: 'Özellik eşlendi.',
                  })
                }
              >
                <option value="">Eşlenmedi</option>
                {local.data?.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          ))}

        {productLevel.length > 0 && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({
                path: `products/${productId}/channel-values/trendyol`,
                method: 'PUT',
                body: { values: valueEntries(productLevel, current) },
                done: 'Değerler kaydedildi.',
              });
            }}
          >
            {productLevel.map((a) => (
              <label key={a.id} className="block text-sm">
                {`${a.name}${a.required ? ' *' : ''}`}
                {a.allowedValues.length > 0 ? (
                  <select
                    className={SELECT}
                    value={current(a)}
                    onChange={(e) => setDraft({ ...draft, [a.id]: e.target.value })}
                  >
                    <option value="">Seçilmedi</option>
                    {a.allowedValues.map((v) => (
                      <option key={v.externalId} value={v.externalId}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    value={current(a)}
                    maxLength={200}
                    onChange={(e) => setDraft({ ...draft, [a.id]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <Button type="submit" className="h-10" disabled={act.isPending}>
              Değerleri kaydet
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
