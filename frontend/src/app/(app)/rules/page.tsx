'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Play, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { RulesTabs } from '@/components/rules/rules-tabs';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import {
  ACTION_PRESETS,
  CONDITION_PRESETS,
  RULES_KEY,
  applyResultMessage,
  applyRules,
  createRule,
  deleteRule,
  describeAction,
  describeCondition,
  fetchRules,
  isSupportedAction,
  simulateRules,
  toggleRule,
} from '@/services/rules';

export default function RulesPage() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: RULES_KEY, queryFn: fetchRules });
  const [open, setOpen] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [lastPriceSuggestions, setLastPriceSuggestions] = useState(0);
  const [name, setName] = useState('');
  const [conditionKey, setConditionKey] = useState('loss');
  const [actionKey, setActionKey] = useState('flag');

  const refresh = () => qc.invalidateQueries({ queryKey: RULES_KEY });
  const onError = (e: unknown) => toast.error(errorMessage(e));

  const toggle = useMutation({
    mutationFn: toggleRule,
    onSuccess: (r) => {
      toast.success(`${r.name}: ${r.isActive ? 'açıldı' : 'kapatıldı'}`);
      void refresh();
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['automations'] });
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: deleteRule,
    onSuccess: () => {
      toast.success('Kural silindi');
      void refresh();
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['automations'] });
    },
    onError,
  });
  const add = useMutation({
    mutationFn: () => {
      const c = CONDITION_PRESETS[conditionKey];
      return createRule({
        name: name.trim(),
        category: c.category,
        conditions: [c.condition],
        actions: [ACTION_PRESETS[actionKey].action],
      });
    },
    onSuccess: () => {
      toast.success('Kural eklendi');
      setName('');
      setOpen(false);
      void refresh();
    },
    onError,
  });
  const simulate = useMutation({
    mutationFn: simulateRules,
    onSuccess: (r) => {
      setLastPriceSuggestions(0);
      const lines = r.lines.map(
        (l) => `> ${l.entityLabel}  ←  ${l.ruleName}: ${l.action}`,
      );
      setLog([
        `$ ${r.rules} aktif kural, son ${r.orders} sipariş üzerinde denendi`,
        ...(lines.length ? lines : ['$ Eşleşen sipariş yok.']),
        `$ ${r.note}`,
        '$ Gerçek veri değişmedi (salt okunur deneme).',
      ]);
    },
    onError,
  });
  const apply = useMutation({
    mutationFn: applyRules,
    onSuccess: (r) => {
      setApplyOpen(false);
      setLastPriceSuggestions(r.priceSuggestions);
      toast.success(applyResultMessage(r));
      setLog([
        `$ ${r.rules} aktif kural, son ${r.orders} gönderilmemiş sipariş ve katalog üzerinde uygulandı`,
        `> İşaretlenen: ${r.flagged}`,
        `> Faturası durdurulan: ${r.held}`,
        `> Kargo önerisi: ${r.carriersSuggested}`,
        `> Fiyat önerisi: ${r.priceSuggestions}`,
        `> Başlık eki eklenen: ${r.titleSuffixAdded}`,
        `> Başlık eki kaldırılan: ${r.titleSuffixRemoved}`,
        `> Zaten işaretli: ${r.alreadyFlagged}`,
        `> Önceki günlükle atlanan: ${r.skippedByLog}`,
        `> Desteklenmeyen aksiyon: ${r.unsupportedActions}`,
      ]);
    },
    onError: (e) => {
      setApplyOpen(false);
      onError(e);
    },
    // Orders and catalog records are updated step by step, so refresh all affected queries.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['automations'] });
    },
  });

  const rules = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Otomasyon Kuralları"
        description="Kodsuz EĞER → O ZAMAN kuralları. Simülasyon salt okunurdur; Şimdi uygula yalnız yerel kayıt yazar (istisna işareti, fatura durdurma, kargo önerisi, onay bekleyen fiyat önerisi ve geri alınabilir başlık eki). Fiyat ve ürün adı doğrudan değişmez, pazaryerine otomatik gönderim yapılmaz."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => simulate.mutate()}
              disabled={simulate.isPending}
            >
              <Play className="size-4" aria-hidden />
              {simulate.isPending ? 'Deneniyor…' : 'Kuralları Simüle Et'}
            </Button>
            <Button
              variant="outline"
              onClick={() => setApplyOpen(true)}
              disabled={apply.isPending}
            >
              <CheckCircle2 className="size-4" aria-hidden />
              {apply.isPending ? 'Uygulanıyor…' : 'Şimdi uygula'}
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden /> Yeni Kural Ekle
            </Button>
          </>
        }
      />
      <RulesTabs active="rules" />

      {query.isLoading ? (
        <p role="status" className="text-sm text-[var(--text-muted)]">
          Kurallar yükleniyor…
        </p>
      ) : query.isError ? (
        <div role="alert" className="saas-card p-5 text-sm">
          <p className="text-[var(--danger-red,#dc2626)]">
            {errorMessage(query.error)}
          </p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void query.refetch()}
          >
            Tekrar dene
          </Button>
        </div>
      ) : rules.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">Henüz kural yok.</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {rules.map((r) => (
            <li key={r.id} className="saas-card p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                    {r.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {r.isSystem ? 'Hazır kural' : 'Özel kural'} · öncelik{' '}
                    {r.priority}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!r.isSystem && (
                    <button
                      type="button"
                      aria-label={`${r.name} kuralını sil`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(r.id)}
                      className="rounded p-1 text-[var(--text-muted)] hover:text-red-600 focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.isActive}
                    aria-label={`${r.name} ${r.isActive ? 'aktif' : 'pasif'}`}
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(r.id)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:ring-offset-2 focus-visible:outline-none ${r.isActive ? 'bg-[var(--finance-green)]' : 'bg-slate-300'}`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${r.isActive ? 'translate-x-5' : ''}`}
                    />
                  </button>
                </div>
              </div>
              <div className="mt-4 space-y-2 text-sm">
                {r.conditions.map((c, i) => (
                  <p key={`c${i}`}>
                    <span className="mr-2 rounded bg-[var(--ai-indigo-soft)] px-1.5 py-0.5 text-xs font-bold text-[var(--ai-indigo-text)]">
                      EĞER
                    </span>
                    {describeCondition(c)}
                  </p>
                ))}
                {r.actions.map((a, i) => (
                  <p key={`a${i}`}>
                    <span className="mr-2 rounded bg-[var(--accent-orange-soft)] px-1.5 py-0.5 text-xs font-bold text-[var(--accent-orange-hover)]">
                      O ZAMAN
                    </span>
                    {describeAction(a)}
                    {!isSupportedAction(a) && (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-[var(--text-muted)]">
                        henüz uygulanmaz
                      </span>
                    )}
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      {lastPriceSuggestions > 0 && (
        <div
          role="status"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <span>
            {lastPriceSuggestions} fiyat önerisi oluşturuldu. Fiyatlar yalnız
            onayınızla güncellenir.
          </span>
          <Button asChild size="sm" variant="outline">
            <Link href="/automations">Otomasyonlar sayfasına git</Link>
          </Button>
        </div>
      )}

      <section
        aria-label="Simülasyon günlüğü"
        className="mt-6 overflow-hidden rounded-xl bg-slate-900"
      >
        <h2 className="border-b border-slate-700 px-4 py-2 font-mono text-xs text-slate-400">
          simülasyon.log
        </h2>
        <pre className="max-h-64 overflow-auto p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-emerald-300">
          {log.length ? log.join('\n') : '$ Kuralları Simüle Et butonuna bas.'}
        </pre>
      </section>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Yeni Kural Ekle</DialogTitle>
            <DialogDescription>Bir koşul ve bir sonuç seç.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <label className="block">
              Kural adı
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] px-3"
              />
            </label>
            <label className="block">
              EĞER
              <select
                value={conditionKey}
                onChange={(e) => setConditionKey(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] bg-white px-2"
              >
                {Object.entries(CONDITION_PRESETS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              O ZAMAN
              <select
                value={actionKey}
                onChange={(e) => setActionKey(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] bg-white px-2"
              >
                {Object.entries(ACTION_PRESETS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                    {!isSupportedAction(v.action) ? ' (henüz uygulanmaz)' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button
              onClick={() => add.mutate()}
              disabled={name.trim().length < 3 || add.isPending}
            >
              {add.isPending ? 'Ekleniyor…' : 'Kuralı Ekle'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={applyOpen}
        onOpenChange={(next) => {
          if (!apply.isPending) setApplyOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kuralları şimdi uygula</DialogTitle>
            <DialogDescription>
              Etkin kurallar son 100 gönderilmemiş siparişe ve satılabilir (ATP)
              stoğa bakar; yalnız yerel kayıt yazar (istisna işareti, yerel
              fatura durdurması, kargo önerisi, Otomasyonlar sayfasında onay bekleyen fiyat
              önerisi ve geri alınabilir başlık eki). Kesilmiş fatura, kargo,
              stok, fiyat ve ürün adı doğrudan değişmez; pazaryerine otomatik
              çağrı yapılmaz.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setApplyOpen(false)}
              disabled={apply.isPending}
            >
              Vazgeç
            </Button>
            <Button onClick={() => apply.mutate()} disabled={apply.isPending}>
              {apply.isPending ? 'Uygulanıyor…' : 'Şimdi uygula'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
