'use client';

import { useState } from 'react';
import { toast } from 'sonner';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  type ClaimDecision,
  useDecideTrendyolClaim,
  useWaitingTrendyolClaims,
  type WaitingClaimItem,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/api';

export const REJECT_REASONS = [
  { id: 451, label: 'Ürün analize gönderilecek', needsFile: false },
  { id: 1651, label: 'İade paketi bana ulaşmadı (iadeden 24 saat sonra)', needsFile: false },
  { id: 51, label: 'Ürün müşteri tarafından hasarlı/kullanılmış', needsFile: true },
  { id: 151, label: 'Üründe parça/aksesuar eksik', needsFile: true },
  { id: 201, label: 'Satılandan farklı ürün iade edildi', needsFile: true },
  { id: 401, label: 'İade edilen ürün veya adet eksik', needsFile: true },
  { id: 2051, label: 'Koruyucu ambalaj (hijyen bandı, mühür) açılmış', needsFile: true },
  {
    id: 2079,
    label: 'Doğru ve sağlam gönderdim; iade eksik, hasarlı veya farklı geldi',
    needsFile: true,
  },
] as const;

export const MAX_CLAIM_FILES = 3;
export const MAX_CLAIM_FILES_BYTES = 5 * 1024 * 1024;
const FILE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

export const needsFile = (reasonId: number): boolean =>
  REJECT_REASONS.some((r) => r.id === reasonId && r.needsFile);

/** Error text for a file selection, or null when it can be sent. The backend re-checks by content. */
export function claimFilesError(
  reasonId: number,
  files: readonly { name: string; size: number; type: string }[],
): string | null {
  if (!needsFile(reasonId)) return files.length > 0 ? 'Bu neden için dosya gönderilmez.' : null;
  if (files.length === 0) return 'Bu neden için en az bir fotoğraf veya belge ekleyin.';
  if (files.length > MAX_CLAIM_FILES) return `En çok ${MAX_CLAIM_FILES} dosya eklenebilir.`;
  if (files.some((f) => !FILE_TYPES.includes(f.type))) return 'Yalnız JPEG, PNG veya PDF.';
  if (files.reduce((n, f) => n + f.size, 0) > MAX_CLAIM_FILES_BYTES) {
    return 'Dosyalar toplam 5 MB’ı aşamaz.';
  }
  return null;
}

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export interface ClaimGroup {
  claimId: string;
  orderNumber: string;
  itemIds: string[];
}

/** One row per claim; its waiting items are decided together. */
export function groupClaims(items: readonly WaitingClaimItem[]): ClaimGroup[] {
  const map = new Map<string, ClaimGroup>();
  for (const i of items) {
    const g = map.get(i.claimId) ?? { claimId: i.claimId, orderNumber: i.orderNumber, itemIds: [] };
    if (!g.itemIds.includes(i.claimItemId)) g.itemIds.push(i.claimItemId);
    map.set(i.claimId, g);
  }
  return [...map.values()];
}

/**
 * INT-TY-03c-2: Trendyol return claims waiting for the seller. The list is a
 * live read made only on demand; approve/reject are live writes, each confirmed.
 * Accepted items restock locally with the next claims pull.
 */
export function TrendyolClaimsPanel({ companyId, accountId }: { companyId: string; accountId: string }) {
  const [load, setLoad] = useState(false);
  const waiting = useWaitingTrendyolClaims(companyId, accountId, load);
  const decide = useDecideTrendyolClaim(companyId, accountId);
  const [done, setDone] = useState<string[]>([]);
  const [target, setTarget] = useState<{ group: ClaimGroup; action: 'approve' | 'reject' } | null>(
    null,
  );
  const [reason, setReason] = useState('451');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);

  const groups = groupClaims(waiting.data?.data ?? []).filter((g) => !done.includes(g.claimId));
  const close = () => {
    setTarget(null);
    setReason('451');
    setDescription('');
    setFiles([]);
  };
  const descOk = description.trim().length > 0 && description.trim().length <= 500;
  const filesError = claimFilesError(Number(reason), files);
  const [reading, setReading] = useState(false);

  const submit = async () => {
    if (!target) return;
    const base = { claimId: target.group.claimId, claimItemIds: target.group.itemIds };
    const body: ClaimDecision =
      target.action === 'approve'
        ? { action: 'approve', ...base }
        : {
            action: 'reject',
            ...base,
            reasonId: Number(reason),
            description: description.trim(),
          };
    if (body.action === 'reject' && files.length > 0) {
      setReading(true);
      try {
        body.files = await Promise.all(
          files.map(async (f) => ({ name: f.name, data: await toBase64(f) })),
        );
      } catch {
        toast.error('Dosyalar okunamadı.');
        return;
      } finally {
        setReading(false);
      }
    }
    decide.mutate(body, {
      onSuccess: () => {
        toast.success(
          target.action === 'approve'
            ? 'İade Trendyol’da onaylandı. Stok, iadeler yeniden çekilince işlenir.'
            : 'Ret talebi Trendyol’a gönderildi.',
        );
        setDone((d) => [...d, target.group.claimId]);
        close();
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        close();
      },
    });
  };

  return (
    <section aria-label="Bekleyen Trendyol iadeleri" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-brand-navy">Bekleyen iadeler (Trendyol)</h3>
          <p className="text-sm text-muted-foreground">
            Son 30 günün onay bekleyen iadeleri. Onay ve ret canlı mağazaya yazılır.
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-10"
          disabled={waiting.isFetching}
          onClick={() => (load ? void waiting.refetch() : setLoad(true))}
        >
          {load ? 'Yenile' : 'Bekleyen iadeleri getir'}
        </Button>
      </div>

      {waiting.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(waiting.error)}</AlertDescription>
        </Alert>
      )}
      {waiting.isSuccess && groups.length === 0 && (
        <p className="text-sm text-muted-foreground">Onay bekleyen iade yok.</p>
      )}
      {waiting.data?.meta.truncated && (
        <p className="text-sm text-amber-700">Liste uzun; yalnızca ilk sayfalar gösteriliyor.</p>
      )}
      {groups.length > 0 && (
        <ul className="divide-y rounded-md border">
          {groups.map((g) => (
            <li key={g.claimId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <span>
                Sipariş <span className="font-mono">{g.orderNumber}</span> · {g.itemIds.length} kalem
              </span>
              <span className="flex gap-2">
                <Button
                  variant="secondary"
                  className="min-h-10"
                  disabled={decide.isPending}
                  onClick={() => setTarget({ group: g, action: 'approve' })}
                >
                  Onayla
                </Button>
                <Button
                  variant="outline"
                  className="min-h-10"
                  disabled={decide.isPending}
                  onClick={() => setTarget({ group: g, action: 'reject' })}
                >
                  Reddet
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {target?.action === 'approve'
                ? 'İade Trendyol’da onaylansın mı?'
                : 'Trendyol’a ret talebi gönderilsin mi?'}
            </DialogTitle>
            <DialogDescription>
              {target?.action === 'approve'
                ? 'Müşteriye iade ödemesi başlar. Geri alınamaz.'
                : 'Trendyol talebi inceler. Bazı nedenler fotoğraf veya belge ister (JPEG, PNG, PDF; en çok 3 dosya, toplam 5 MB).'}
            </DialogDescription>
          </DialogHeader>
          {target?.action === 'reject' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="reject-reason">Neden</Label>
                <Select
                  value={reason}
                  onValueChange={(v) => {
                    setReason(v);
                    if (!needsFile(Number(v))) setFiles([]);
                  }}
                >
                  <SelectTrigger id="reject-reason" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REJECT_REASONS.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="reject-desc">Açıklama</Label>
                <Textarea
                  id="reject-desc"
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              {needsFile(Number(reason)) && (
                <div className="space-y-2">
                  <Label htmlFor="reject-files">Fotoğraf / belge</Label>
                  <input
                    id="reject-files"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,application/pdf"
                    className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-2"
                    onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                  />
                  {filesError && <p className="text-sm text-destructive">{filesError}</p>}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Vazgeç
            </Button>
            <Button
              variant={target?.action === 'approve' ? 'default' : 'destructive'}
              disabled={
                decide.isPending ||
                reading ||
                (target?.action === 'reject' && (!descOk || filesError !== null))
              }
              onClick={() => void submit()}
            >
              Gönder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
