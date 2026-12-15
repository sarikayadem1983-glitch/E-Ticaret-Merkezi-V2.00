'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { FormField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { useBrands, useCategories, useCreateBrand, useCreateCategory } from '@/hooks/catalog';
import { errorMessage } from '@/lib/api';
import { slugify } from '@/lib/catalog';

export type TaxonomyKind = 'category' | 'brand';

/**
 * Adds a tenant-wide category or brand. Mounted only while open, so closing
 * forgets what was typed. `onCreated` gets the new id (e.g. to preselect it).
 */
export function TaxonomyDialog({
  kind,
  open,
  onOpenChange,
  onCreated,
}: {
  kind: TaxonomyKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (id: string) => void;
}) {
  const createCategory = useCreateCategory();
  const createBrand = useCreateBrand();
  const categories = useCategories();
  const brands = useBrands();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const isCategory = kind === 'category';
  const label = isCategory ? 'Kategori' : 'Marka';
  const pending = createCategory.isPending || createBrand.isPending;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation(); // the portal would bubble into a surrounding form
    const trimmed = name.trim();
    if (trimmed === '') {
      setError(`${label} adı zorunlu.`);
      return;
    }
    const slug = slugify(trimmed);
    if (isCategory && slug === '') {
      setError('Ad en az bir harf veya rakam içermeli.');
      return;
    }
    setError(null);
    try {
      const res = isCategory
        ? await createCategory.mutateAsync({ name: trimmed, slug, parentId: parentId || null })
        : await createBrand.mutateAsync({ name: trimmed });
      toast.success(`${label} eklendi: ${res.data.name}`);
      onCreated?.(res.data.id);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const existing = (isCategory ? categories.data : brands.data) ?? [];
  const duplicate = existing.some((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} autoComplete="off" className="space-y-4">
          <DialogHeader>
            <DialogTitle>{label} ekle</DialogTitle>
            <DialogDescription>
              {label} tüm firmalarda ortak kullanılır.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <FormField
            id="taxonomy-name"
            label={`${label} adı`}
            required
            hint={duplicate ? 'Bu adla kayıtlı bir kayıt zaten var.' : undefined}
          >
            <Input
              id="taxonomy-name"
              value={name}
              maxLength={150}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              placeholder={isCategory ? 'Örn. Drone' : 'Örn. DRC'}
            />
          </FormField>
          {isCategory && (
            <FormField id="taxonomy-parent" label="Üst kategori" hint="Boş bırakırsanız ana kategori olur.">
              <NativeSelect id="taxonomy-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Ana kategori</option>
                {(categories.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Vazgeç
            </Button>
            <Button type="submit" disabled={pending}>
              Ekle
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
