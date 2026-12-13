'use client';

import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useProducts } from '@/hooks/catalog';
import { useWarehouses } from '@/hooks/inventory';
import { type Supplier, usePurchasingAction } from '@/hooks/purchasing';
import { errorMessage } from '@/lib/api';
import { variantLabel } from '@/lib/catalog';

interface DraftLine {
  variantId: string;
  label: string;
  quantity: number;
  unitCost: string;
}

export function NewOrderForm({
  companyId,
  suppliers,
}: {
  companyId: string;
  suppliers: Supplier[];
}) {
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const warehouses = useWarehouses(companyId);
  const products = useProducts({
    page: 1,
    perPage: 20,
    search,
    status: 'all',
    companyId,
    categoryId: '',
    brandId: '',
  });
  const action = usePurchasingAction();
  const variants = (products.data?.data ?? []).flatMap((p) =>
    p.variants.map((v) => ({
      id: v.id,
      label: `${p.name}${variantLabel(v) ? ` · ${variantLabel(v)}` : ''} (${v.sku})`,
    })),
  );
  const count = Number(quantity);
  const cost = unitCost.replace(',', '.');
  const costValid = cost === '' || /^\d{1,10}(\.\d{1,2})?$/.test(cost);
  const canAdd =
    !!variantId &&
    Number.isInteger(count) &&
    count > 0 &&
    costValid &&
    !lines.some((l) => l.variantId === variantId);

  return (
    <section aria-labelledby="new-order-title" className="space-y-3 rounded-lg border bg-card p-4">
      <h2 id="new-order-title" className="text-lg font-semibold text-brand-navy">
        Yeni sipariş
      </h2>
      {action.error && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(action.error)}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <NativeSelect aria-label="Tedarikçi" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
          <option value="">Tedarikçi seçin</option>
          {suppliers
            .filter((s) => s.isActive)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </NativeSelect>
        <NativeSelect aria-label="Depo" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
          <option value="">Depo seçin</option>
          {(warehouses.data ?? [])
            .filter((w) => w.isActive)
            .map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
        </NativeSelect>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr_6rem_8rem_auto]">
        <Input aria-label="Ürün ara" placeholder="Ürün ara" value={search} onChange={(e) => setSearch(e.target.value)} />
        <NativeSelect aria-label="Varyant" value={variantId} onChange={(e) => setVariantId(e.target.value)}>
          <option value="">Varyant seçin</option>
          {variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </NativeSelect>
        <Input aria-label="Adet" placeholder="Adet" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <Input aria-label="Birim alış (TL, KDV hariç)" placeholder="Birim alış" inputMode="decimal" aria-invalid={!costValid} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
        <Button
          type="button"
          variant="outline"
          disabled={!canAdd}
          onClick={() => {
            setLines([
              ...lines,
              {
                variantId,
                label: variants.find((v) => v.id === variantId)?.label ?? variantId,
                quantity: count,
                unitCost: cost,
              },
            ]);
            setVariantId('');
            setQuantity('');
            setUnitCost('');
          }}
        >
          Satır ekle
        </Button>
      </div>
      {lines.length > 0 && (
        <ul className="divide-y text-sm">
          {lines.map((l) => (
            <li key={l.variantId} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 truncate">
                {l.label}: {l.quantity} adet{l.unitCost && `, ${l.unitCost} TL`}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setLines(lines.filter((x) => x.variantId !== l.variantId))}
              >
                Kaldır
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="brand"
        disabled={!supplierId || !warehouseId || lines.length === 0 || action.isPending}
        onClick={() =>
          action.mutate(
            {
              path: 'orders',
              body: {
                supplierId,
                warehouseId,
                lines: lines.map((l) => ({
                  variantId: l.variantId,
                  quantity: l.quantity,
                  ...(l.unitCost ? { unitCost: l.unitCost } : {}),
                })),
              },
            },
            { onSuccess: () => setLines([]) },
          )
        }
      >
        Siparişi oluştur
      </Button>
    </section>
  );
}
