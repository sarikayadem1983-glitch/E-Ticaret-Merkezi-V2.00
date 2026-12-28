'use client';

import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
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
import { useProducts } from '@/hooks/catalog';
import { useLinkOrderItem } from '@/hooks/orders';
import { errorMessage } from '@/lib/api';
import { variantLabel } from '@/lib/catalog';
import type { OrderItem } from '@/lib/types';
import { cn } from '@/lib/utils';

export function LinkItemDialog({
  orderId,
  companyId,
  item,
  onClose,
}: {
  orderId: string;
  companyId: string;
  item: OrderItem;
  onClose: () => void;
}) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const link = useLinkOrderItem(orderId);

  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);

  const products = useProducts({
    page: 1,
    perPage: 20,
    search,
    status: 'all',
    companyId,
    categoryId: '',
    brandId: '',
  });

  const variants = (products.data?.data ?? []).flatMap((p) =>
    p.variants.map((v) => ({
      id: v.id,
      productName: p.name,
      attrs: variantLabel(v),
      sku: v.sku,
      barcode: v.barcode,
    })),
  );

  const submit = () => {
    if (!selectedId) return;
    link.mutate(
      { itemId: item.id, variantId: selectedId },
      {
        onSuccess: () => {
          toast.success('Sipariş kalemi ürüne bağlandı');
          onClose();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !link.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ürüne bağla</DialogTitle>
          <DialogDescription>
            {item.name} kalemi için firmanın ürünlerinden bir varyant seçin.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ürün adı, SKU veya barkod ara…"
              aria-label="Firma ürünlerinde ara"
              className="h-10 pl-9"
            />
          </div>

          <div className="max-h-72 overflow-y-auto rounded-lg border">
            {products.isLoading ? (
              <p className="p-4 text-sm text-muted-foreground">Yükleniyor…</p>
            ) : products.isError ? (
              <p role="alert" className="p-4 text-sm text-destructive">
                {errorMessage(products.error)}
              </p>
            ) : variants.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                Eşleşen ürün varyantı bulunamadı.
              </p>
            ) : (
              <ul className="divide-y">
                {variants.map((v) => {
                  const chosen = selectedId === v.id;
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        aria-pressed={chosen}
                        onClick={() => setSelectedId(v.id)}
                        className={cn(
                          'flex w-full flex-col gap-0.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60',
                          chosen && 'bg-brand-orange/10 ring-1 ring-inset ring-brand-orange',
                        )}
                      >
                        <span className="font-medium text-brand-navy">
                          {v.productName}
                          {v.attrs ? ` · ${v.attrs}` : ''}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          SKU: {v.sku}
                          {v.barcode ? ` · Barkod: ${v.barcode}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={link.isPending}
            onClick={onClose}
          >
            Vazgeç
          </Button>
          <Button
            type="button"
            variant="brand"
            disabled={!selectedId || link.isPending}
            onClick={submit}
          >
            {link.isPending ? 'Bağlanıyor…' : 'Bağla'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
