'use client';

import Link from 'next/link';
import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { RulesTabs } from '@/components/rules/rules-tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  type AutomationRule,
  type AutomationSuggestion,
  type EvaluationResult,
  useAutomationAction,
  useAutomationRules,
  useAutomationSuggestions,
} from '@/hooks/automations';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { errorMessage } from '@/lib/api';
import { describeRule, parsePercent } from '@/lib/automations';
import { formatAmount } from '@/lib/money';

const SKIPPED: Record<keyof EvaluationResult['skipped'], string> = {
  notMatched: 'stok koşulu dışında',
  noStock: 'stoğu bilinmiyor',
  noListPrice: 'liste fiyatı yok',
  unchanged: 'fiyat zaten aynı',
  guard: 'sınır dışı fiyat',
  currency: 'TL olmayan fiyat',
  duplicate: 'başka kuralın önerisi var',
  notRaise: 'kanal fiyatı zaten daha yüksek',
};

function evaluationText({ created, skipped }: EvaluationResult): string {
  const parts = (Object.keys(SKIPPED) as (keyof EvaluationResult['skipped'])[])
    .filter((key) => (skipped[key] ?? 0) > 0)
    .map((key) => `${skipped[key]} ${SKIPPED[key]}`);
  return `${created} öneri oluşturuldu.${parts.length ? ` Atlanan: ${parts.join(', ')}.` : ''}`;
}

function NewRuleForm({ companyId }: { companyId: string }) {
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('trendyol');
  const [stockOperator, setStockOperator] = useState<'lte' | 'gte'>('lte');
  const [threshold, setThreshold] = useState('');
  const [percent, setPercent] = useState('');
  const action = useAutomationAction();
  const stockThreshold = Number(threshold);
  const parsed = parsePercent(percent);
  const valid =
    !!name.trim() && /^\d{1,6}$/.test(threshold.trim()) && parsed !== null && !action.isPending;

  return (
    <form
      className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        action.mutate(
          {
            path: 'rules',
            body: { companyId, name, channel, stockOperator, stockThreshold, percent: parsed },
          },
          {
            onSuccess: () => {
              setName('');
              setThreshold('');
              setPercent('');
            },
          },
        );
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="rule-name">Kural adı</Label>
        <Input id="rule-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="rule-channel">Kanal</Label>
        <NativeSelect id="rule-channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="trendyol">Trendyol</option>
          <option value="hepsiburada">Hepsiburada</option>
        </NativeSelect>
      </div>
      <div className="space-y-1">
        <Label htmlFor="rule-threshold">Stok koşulu</Label>
        <div className="flex gap-2">
          <NativeSelect
            aria-label="Stok karşılaştırması"
            value={stockOperator}
            onChange={(e) => setStockOperator(e.target.value as 'lte' | 'gte')}
          >
            <option value="lte">En fazla</option>
            <option value="gte">En az</option>
          </NativeSelect>
          <Input
            id="rule-threshold"
            inputMode="numeric"
            placeholder="Adet"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="rule-percent">Liste fiyatına % (-50 … 100)</Label>
        <Input
          id="rule-percent"
          inputMode="decimal"
          placeholder="ör. 10 veya -5"
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
        />
      </div>
      <div className="flex items-end">
        <Button type="submit" variant="brand" className="w-full" disabled={!valid}>
          Kural ekle
        </Button>
      </div>
      {action.error && (
        <Alert variant="destructive" className="sm:col-span-2 lg:col-span-5">
          <AlertDescription>{errorMessage(action.error)}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

function RuleRow({ rule }: { rule: AutomationRule }) {
  const action = useAutomationAction();
  const [result, setResult] = useState('');
  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {rule.name}{' '}
          {rule.sourceRuleId && <Badge variant="secondary">Kural motoru</Badge>}{' '}
          {!rule.isActive && <Badge variant="outline">Kapalı</Badge>}
        </p>
        <p className="text-sm text-muted-foreground">{describeRule(rule)}</p>
        <p role="status" className="text-sm">
          {action.error ? <span className="text-destructive">{errorMessage(action.error)}</span> : result}
        </p>
      </div>
      {rule.sourceRuleId ? (
        <Button asChild variant="outline" size="sm">
          <Link href="/rules">Kuralı yönet</Link>
        </Button>
      ) : (
        <>
      <Button
        variant="outline"
        size="sm"
        disabled={!rule.isActive || action.isPending}
        onClick={() => {
          setResult('');
          action.mutate(
            { path: `rules/${rule.id}/evaluate` },
            { onSuccess: (r) => setResult(evaluationText(r.data as EvaluationResult)) },
          );
        }}
      >
        Değerlendir
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={action.isPending}
        onClick={() =>
          action.mutate({
            path: `rules/${rule.id}`,
            method: 'PATCH',
            body: { isActive: !rule.isActive },
          })
        }
      >
        {rule.isActive ? 'Kapat' : 'Aç'}
      </Button>
        </>
      )}
    </li>
  );
}

function Suggestions({ items }: { items: AutomationSuggestion[] }) {
  // Kept above the rows: a refused suggestion leaves the list, its message stays.
  const action = useAutomationAction();
  const [confirming, setConfirming] = useState('');
  return (
    <>
      {action.error && (
        <Alert variant="destructive" className="mb-3">
          <AlertDescription>{errorMessage(action.error)}</AlertDescription>
        </Alert>
      )}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Onay bekleyen öneri yok.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card px-4">
          {items.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">
                  {s.productName} ({s.sku})
                </p>
                <p>
                  {s.channel}:{' '}
                  {s.currentAmount ? formatAmount(s.currentAmount, s.currency) : 'fiyat yok'} yerine{' '}
                  <strong>{formatAmount(s.proposedAmount, s.currency)}</strong>
                </p>
                <p className="text-muted-foreground">
                  Liste {formatAmount(s.listAmount, s.currency)} · stok {s.stockAvailable} ·{' '}
                  {s.ruleName}
                </p>
              </div>
              <Button
                variant="brand"
                size="sm"
                disabled={action.isPending}
                onClick={() => {
                  if (confirming !== s.id) return setConfirming(s.id);
                  setConfirming('');
                  action.mutate({ path: `suggestions/${s.id}/approve` });
                }}
              >
                {confirming === s.id ? 'Fiyat değişsin, onaylıyorum' : 'Onayla ve uygula'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={action.isPending}
                onClick={() => {
                  setConfirming('');
                  action.mutate({ path: `suggestions/${s.id}/reject` });
                }}
              >
                Reddet
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function AutomationsPage() {
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const companies = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const rules = useAutomationRules(companyId);
  const suggestions = useAutomationSuggestions(companyId);
  const error = companies.error ?? rules.error ?? suggestions.error;

  return (
    <>
      <PageHeader
        title="Fiyat Kuralları"
        description="Stok koşuluna bağlı fiyat kuralları. Onayınız olmadan hiçbir şey değişmez; stok adedi değiştirilmez. Onaylanan fiyat pazaryerine yalnızca elle “Trendyol'a gönder” ile gider."
      />
      <RulesTabs active="automations" />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}
      <div className="mb-6 max-w-sm space-y-1">
        <Label htmlFor="company">Firma</Label>
        <NativeSelect
          id="company"
          value={companyId}
          disabled={companyLocked}
          title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
          onChange={(e) => setCompanyId(e.target.value)}
        >
          <option value="">Firma seçin</option>
          {(companies.data?.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </NativeSelect>
      </div>

      {!companyId ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Devam etmek için firma seçin.
        </p>
      ) : (
        <div className="space-y-8">
          <section aria-labelledby="rules-title">
            <h2 id="rules-title" className="mb-3 text-lg font-semibold text-brand-navy">
              Kurallar
            </h2>
            <NewRuleForm key={companyId} companyId={companyId} />
            {rules.isPending ? (
              <Skeleton className="mt-3 h-24 w-full" />
            ) : rules.data?.length ? (
              <ul className="mt-3 divide-y rounded-lg border bg-card px-4">
                {rules.data.map((r) => (
                  <RuleRow key={r.id} rule={r} />
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">Henüz kural yok.</p>
            )}
          </section>

          <section aria-labelledby="suggestions-title">
            <h2 id="suggestions-title" className="mb-3 text-lg font-semibold text-brand-navy">
              Onay bekleyen öneriler
            </h2>
            {suggestions.isPending ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <Suggestions key={companyId} items={suggestions.data ?? []} />
            )}
          </section>
        </div>
      )}
    </>
  );
}
