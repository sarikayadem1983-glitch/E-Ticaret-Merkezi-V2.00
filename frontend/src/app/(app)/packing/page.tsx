'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Barcode, ScanLine } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { PickingListDialog } from '@/components/packing/picking-list-dialog';
import { Button } from '@/components/ui/button';
import { useCompanyFilter } from '@/hooks/use-company-filter';
import { ApiError, errorMessage } from '@/lib/api';
import {
  PACKING_KEY,
  fetchPackingQueue,
  nextBarcode,
  progress,
  scanPacking,
} from '@/services/packing';

function beep(freq: number, ms: number) {
  try {
    const Ctx = window.AudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
    osc.onended = () => void ctx.close();
  } catch {
    /* Ses desteklenmiyorsa sessiz geç. */
  }
}

export default function PackingPage() {
  const qc = useQueryClient();
  const { companyId } = useCompanyFilter();
  const queue = useQuery({
    queryKey: [...PACKING_KEY, companyId],
    queryFn: () => fetchPackingQueue(companyId || undefined),
    refetchInterval: 30_000,
  });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [code, setCode] = useState('');
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPickedId(null);
    setCode('');
  }
  const input = useRef<HTMLInputElement>(null);

  const orders = queue.data ?? [];
  const active = orders.find((o) => o.id === pickedId) ?? orders[0] ?? null;

  const scanMutation = useMutation({
    mutationFn: (barcode: string) => scanPacking(active!.id, barcode),
    onSuccess: (r) => {
      beep(880, 120);
      if (r.completed) {
        toast.success(
          `${active?.orderNo ?? 'Sipariş'} paketlendi. Kargo etiketi ve fatura ayrıca oluşturulur.`,
        );
        setPickedId(null);
      }
      void qc.invalidateQueries({ queryKey: PACKING_KEY });
    },
    onError: (e) => {
      beep(180, 350);
      setFlash(true);
      window.setTimeout(() => setFlash(false), 450);
      toast.error(
        e instanceof ApiError && e.code === 'WRONG_BARCODE'
          ? 'Yanlış ürün okutuldu.'
          : e instanceof ApiError && e.code === 'ALREADY_SCANNED'
            ? 'Bu üründen yeterince okutuldu.'
            : errorMessage(e),
      );
      void qc.invalidateQueries({ queryKey: PACKING_KEY });
    },
  });

  const scan = (barcode: string) => {
    if (active && !scanMutation.isPending) scanMutation.mutate(barcode);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim()) scan(code.trim());
    setCode('');
    input.current?.focus();
  };

  const next = active ? nextBarcode(active) : undefined;

  return (
    <div
      className={flash ? 'flash-red -m-4 rounded-xl p-4 sm:-m-6 sm:p-6' : ''}
    >
      <PageHeader
        title="Paketleme Asistanı"
        description="Barkod okutarak siparişi doğrula. Son ürünle sipariş paketlendi olur; etiket ve fatura ayrı oluşturulur."
        actions={<PickingListDialog orders={orders} />}
      />
      {queue.isLoading ? (
        <p role="status" className="text-sm text-[var(--text-muted)]">
          Paketleme kuyruğu yükleniyor…
        </p>
      ) : queue.isError ? (
        <div role="alert" className="saas-card p-5 text-sm">
          <p className="text-red-600">{errorMessage(queue.error)}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void queue.refetch()}
          >
            Tekrar dene
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <section
            className="saas-card lg:col-span-4"
            aria-label="Paketleme kuyruğu"
          >
            <h2 className="font-display border-b border-[var(--border-default)] px-4 py-3 text-[15px] font-bold">
              Paketleme Kuyruğu
            </h2>
            {orders.length === 0 ? (
              <p className="p-4 text-sm text-[var(--text-muted)]">
                Paketlenecek sipariş yok.
              </p>
            ) : (
              <ul>
                {orders.map((o) => {
                  const p = progress(o);
                  return (
                    <li key={o.id}>
                      <button
                        type="button"
                        onClick={() => setPickedId(o.id)}
                        aria-pressed={o.id === active?.id}
                        className={`flex w-full items-center gap-3 border-b border-[var(--border-table)] px-4 py-3 text-left hover:bg-[var(--bg-canvas)] ${o.id === active?.id ? 'bg-[var(--accent-orange-soft)]' : ''}`}
                      >
                        <MarketplaceBadge channel={o.channel} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-xs font-semibold">
                            {o.orderNo ?? o.id.slice(0, 8)}
                          </span>
                        </span>
                        <span className="rounded-full bg-[var(--warn-amber-soft)] px-2 py-0.5 text-xs font-medium text-[var(--warn-amber-text)] tabular-nums">
                          {o.packStatus === 'PACKING'
                            ? 'Paketleniyor'
                            : 'Bekliyor'}{' '}
                          {p.scanned}/{p.required}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            className="space-y-4 lg:col-span-8"
            aria-label="Aktif sipariş"
          >
            {!active ? (
              <div className="saas-card p-8 text-center text-sm text-[var(--text-muted)]">
                Bekleyen sipariş yok.
              </div>
            ) : (
              <>
                <div className="saas-card p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <MarketplaceBadge channel={active.channel} showName />
                    <span className="font-mono text-sm font-semibold">
                      {active.orderNo ?? active.id.slice(0, 8)}
                    </span>
                  </div>
                  <form onSubmit={submit} className="mt-4 flex flex-wrap gap-2">
                    <label className="sr-only" htmlFor="barcode">
                      Barkod
                    </label>
                    <div className="relative min-w-52 flex-1">
                      <Barcode
                        className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--text-muted)]"
                        aria-hidden
                      />
                      <input
                        id="barcode"
                        ref={input}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        disabled={scanMutation.isPending}
                        maxLength={100}
                        autoFocus
                        placeholder="Barkodu okut veya yaz, Enter"
                        className="h-10 w-full rounded-lg border border-[var(--border-default)] pr-3 pl-9 font-mono text-sm focus:border-[var(--accent-orange)] focus:ring-2 focus:ring-[var(--accent-orange-soft)] focus:outline-none"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!next || scanMutation.isPending}
                      onClick={() => next && scan(next)}
                    >
                      <ScanLine className="size-4" aria-hidden /> Sıradaki ürünü
                      elle onayla
                    </Button>
                  </form>
                </div>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {active.lines.map((l) => {
                    const done = l.scannedQty >= l.requiredQty;
                    return (
                      <li
                        key={l.barcode}
                        className={`saas-card p-4 ${done ? 'border-[var(--finance-green)]' : ''}`}
                      >
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {l.name}
                        </p>
                        <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                          {l.sku}
                        </p>
                        {l.barcode && l.barcode.trim() !== l.sku.trim() && (
                          <p className="font-mono text-xs text-[var(--text-muted)]">
                            {l.barcode}
                          </p>
                        )}
                        <p
                          className={`mt-3 text-2xl font-bold tabular-nums ${done ? 'text-[var(--finance-green-dark)]' : 'text-[var(--text-primary)]'}`}
                        >
                          {l.scannedQty} / {l.requiredQty}
                          <span className="ml-2 text-xs font-medium text-[var(--text-muted)]">
                            okutulan / gerekli
                          </span>
                        </p>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
