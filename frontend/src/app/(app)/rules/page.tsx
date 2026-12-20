'use client';

import { useQuery } from '@tanstack/react-query';
import { Play, Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ACTION_LABELS,
  CONDITION_LABELS,
  fetchRules,
  simulateRules,
  type Action,
  type Condition,
  type Rule,
} from '@/services/rules';

export default function RulesPage() {
  const query = useQuery({
    queryKey: ['automation-rules'],
    queryFn: fetchRules,
  });
  const [added, setAdded] = useState<Rule[]>([]);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [condition, setCondition] = useState<Condition>('loss');
  const [action, setAction] = useState<Action>('pause-listing');

  const rules: Rule[] = [...(query.data ?? []), ...added].map((r) =>
    r.id in toggled ? { ...r, active: toggled[r.id] } : r,
  );

  const add = () => {
    if (!name.trim()) return;
    setAdded((r) => [
      ...r,
      {
        id: `local-${r.length + 1}`,
        name: name.trim(),
        description: 'Özel kural',
        condition,
        action,
        active: true,
      },
    ]);
    setName('');
    setOpen(false);
  };

  return (
    <div>
      <PageHeader
        title="Otomasyon Kuralları"
        description="Kodsuz EĞER → O ZAMAN kuralları. Önizleme: kurallar henüz siparişleri değiştirmez."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setLog(simulateRules(rules))}
            >
              <Play className="size-4" aria-hidden /> Kuralları Simüle Et
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden /> Yeni Kural Ekle
            </Button>
          </>
        }
      />
      <ul className="grid gap-4 md:grid-cols-2">
        {rules.map((r) => (
          <li key={r.id} className="saas-card p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                  {r.name}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {r.description}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={r.active}
                aria-label={`${r.name} ${r.active ? 'aktif' : 'pasif'}`}
                onClick={() => setToggled((t) => ({ ...t, [r.id]: !r.active }))}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:ring-offset-2 focus-visible:outline-none ${r.active ? 'bg-[var(--finance-green)]' : 'bg-slate-300'}`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${r.active ? 'translate-x-5' : ''}`}
                />
              </button>
            </div>
            <div className="mt-4 space-y-2 text-sm">
              <p>
                <span className="mr-2 rounded bg-[var(--ai-indigo-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--ai-indigo-text)]">
                  EĞER
                </span>
                {CONDITION_LABELS[r.condition]}
              </p>
              <p>
                <span className="mr-2 rounded bg-[var(--accent-orange-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--accent-orange-hover)]">
                  O ZAMAN
                </span>
                {ACTION_LABELS[r.action]}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <section
        aria-label="Simülasyon günlüğü"
        className="mt-6 overflow-hidden rounded-xl bg-slate-900"
      >
        <h2 className="border-b border-slate-700 px-4 py-2 font-mono text-xs text-slate-400">
          simülasyon.log
        </h2>
        <pre className="max-h-64 overflow-auto p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap text-emerald-300">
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
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] px-3"
              />
            </label>
            <label className="block">
              EĞER
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as Condition)}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] bg-white px-2"
              >
                {Object.entries(CONDITION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              O ZAMAN
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as Action)}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-default)] bg-white px-2"
              >
                {Object.entries(ACTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button onClick={add} disabled={!name.trim()}>
              Kuralı Ekle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
