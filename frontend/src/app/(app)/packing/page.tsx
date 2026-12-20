'use client';

import { useQuery } from '@tanstack/react-query';
import { Barcode, CheckCircle2, ScanLine, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import {
  fetchPackingQueue,
  progress,
  scanBarcode,
  type PackingOrder,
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
  const queue = useQuery({
    queryKey: ['packing-queue'],
    queryFn: fetchPackingQueue,
  });
  const [updated, setUpdated] = useState<Record<string, PackingOrder>>({});
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [code, setCode] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const orders = (queue.data ?? []).map((o) => updated[o.id] ?? o);
  const activeId =
    pickedId ?? orders.find((o) => o.status === 'waiting')?.id ?? null;
  const active = orders.find((o) => o.id === activeId) ?? null;

  const scan = (barcode: string) => {
    if (!active) return;
    const result = scanBarcode(active, barcode);
    if (!result.ok) {
      beep(180, 350);
      setFlash(true);
      window.setTimeout(() => setFlash(false), 450);
      toast.error(
        result.reason === 'wrong-product'
          ? 'Yanlış ürün okutuldu.'
          : 'Bu üründen yeterince okutuldu.',
      );
      return;
    }
    beep(880, 120);
    setUpdated((u) => ({ ...u, [active.id]: result.order }));
    if (result.completed) {
      toast.success(
        `${active.orderNo} paketlendi. Kargo etiketi ve fatura tetiklenecek (simülasyon).`,
      );
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim()) scan(code);
    setCode('');
    input.current?.focus();
  };

  const nextBarcode = active?.lines.find(
    (l) => l.scanned < l.required,
  )?.barcode;

  return (
    <div
      className={flash ? 'flash-red -m-4 rounded-xl p-4 sm:-m-6 sm:p-6' : ''}
    >
      <PageHeader
        title="Paketleme Asistanı"
        description="Barkod okutarak siparişi doğrula; son ürünle birlikte etiket ve fatura tetiklenir."
      />
      <p className="mb-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
        Önizleme: sıra ve ürünler örnek veridir. Gerçek paketleme kuyruğu
        sonraki aşamada bağlanacak.
      </p>
      <div className="grid gap-4 lg:grid-cols-12">
        <section
          className="saas-card lg:col-span-4"
          aria-label="Paketleme kuyruğu"
        >
          <h2 className="font-display border-b border-[var(--border-default)] px-4 py-3 text-[15px] font-bold">
            Paketleme Kuyruğu
          </h2>
          <ul>
            {orders.map((o) => {
              const p = progress(o);
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => setPickedId(o.id)}
                    aria-pressed={o.id === activeId}
                    className={`flex w-full items-center gap-3 border-b border-[var(--border-table)] px-4 py-3 text-left hover:bg-[var(--bg-canvas)] ${o.id === activeId ? 'bg-[var(--accent-orange-soft)]' : ''}`}
                  >
                    <MarketplaceBadge code={o.channel} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[13px] font-semibold">
                        {o.orderNo}
                      </span>
                      <span className="block text-xs text-[var(--text-muted)]">
                        {o.customer}
                      </span>
                    </span>
                    {o.status === 'packed' ? (
                      <span className="rounded-full bg-[var(--finance-green-soft)] px-2 py-0.5 text-xs font-medium text-[var(--finance-green-text)]">
                        Paketlendi
                      </span>
                    ) : (
                      <span className="rounded-full bg-[var(--warn-amber-soft)] px-2 py-0.5 text-xs font-medium text-[var(--warn-amber-text)] tabular-nums">
                        Bekliyor {p.scanned}/{p.required}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-4 lg:col-span-8" aria-label="Aktif sipariş">
          {!active ? (
            <div className="saas-card p-8 text-center text-sm text-[var(--text-muted)]">
              Bekleyen sipariş yok.
            </div>
          ) : (
            <>
              <div className="saas-card p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <MarketplaceBadge code={active.channel} showName />
                  <span className="font-mono text-sm font-semibold">
                    {active.orderNo}
                  </span>
                  <span className="text-sm text-[var(--text-muted)]">
                    {active.customer}
                  </span>
                  {active.status === 'packed' && (
                    <span className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-[var(--finance-green-text)]">
                      <CheckCircle2 className="size-4" aria-hidden /> Paketlendi
                    </span>
                  )}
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
                      disabled={active.status === 'packed'}
                      placeholder="Barkodu okut veya yaz, Enter"
                      className="h-10 w-full rounded-lg border border-[var(--border-default)] pr-3 pl-9 font-mono text-sm focus:border-[var(--accent-orange)] focus:ring-2 focus:ring-[var(--accent-orange-soft)] focus:outline-none"
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={active.status === 'packed' || !nextBarcode}
                    onClick={() => nextBarcode && scan(nextBarcode)}
                    className="bg-[var(--finance-green)] text-white hover:bg-[var(--finance-green-dark)]"
                  >
                    <ScanLine className="size-4" aria-hidden /> Doğru Barkod
                    Okut
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={active.status === 'packed'}
                    onClick={() => scan('0000000000000')}
                    className="border-[var(--danger-red)] text-[var(--danger-red-dark)]"
                  >
                    <TriangleAlert className="size-4" aria-hidden /> Yanlış Ürün
                    Okut
                  </Button>
                </form>
              </div>
              <ul className="grid gap-3 sm:grid-cols-2">
                {active.lines.map((l) => {
                  const done = l.scanned >= l.required;
                  return (
                    <li
                      key={l.sku}
                      className={`saas-card p-4 ${done ? 'border-[var(--finance-green)]' : ''}`}
                    >
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {l.name}
                      </p>
                      <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                        {l.sku}
                      </p>
                      <p className="font-mono text-xs text-[var(--text-muted)]">
                        {l.barcode}
                      </p>
                      <p
                        className={`mt-3 text-2xl font-bold tabular-nums ${done ? 'text-[var(--finance-green-dark)]' : 'text-[var(--text-primary)]'}`}
                      >
                        {l.scanned} / {l.required}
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
    </div>
  );
}
