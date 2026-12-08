'use client';

import { ArrowLeft, FileText, Pencil, Plug, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { FormField } from '@/components/form-field';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  type AccountInput,
  useEInvoiceAccounts,
  useRemoveEInvoiceAccount,
  useSaveEInvoiceAccount,
  useTestEInvoiceAccount,
} from '@/hooks/e-invoice';
import { useCompany } from '@/hooks/queries';
import { ApiError, errorMessage } from '@/lib/api';
import {
  type AccountMode,
  type EInvoiceAccount,
  MODE_LABEL,
  PROVIDERS,
  type ProviderCode,
} from '@/lib/e-invoice';

const PREFIX = /^[A-Z0-9]{3}$/;

/**
 * Create or edit an integrator account. Credentials are write-only: stored values are
 * never shown, only the masked hint. Mounted only while open, so closing forgets input.
 */
function AccountForm({
  companyId,
  account,
  onClose,
}: {
  companyId: string;
  account?: EInvoiceAccount;
  onClose: () => void;
}) {
  const save = useSaveEInvoiceAccount(companyId);
  const [provider, setProvider] = useState<ProviderCode>(account?.provider ?? 'trendyol-efaturam');
  const [mode, setMode] = useState<AccountMode>(account?.mode ?? 'test');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [prefixEarsiv, setPrefixEarsiv] = useState(account?.prefixEarsiv ?? '');
  const [prefixEfatura, setPrefixEfatura] = useState(account?.prefixEfatura ?? '');
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const creds = email !== '' || password !== '';
    if ((!account || creds) && (email.trim() === '' || password === '')) {
      setError('E-posta ve parola birlikte girilmeli');
      return;
    }
    for (const p of [prefixEarsiv, prefixEfatura]) {
      if (p !== '' && !PREFIX.test(p)) {
        setError('Seri 3 büyük harf/rakam olmalı');
        return;
      }
    }
    const input: AccountInput = {
      mode,
      ...(account ? {} : { provider }),
      ...(creds ? { email: email.trim(), password } : {}),
      ...(prefixEarsiv ? { prefixEarsiv } : {}),
      ...(prefixEfatura ? { prefixEfatura } : {}),
    };
    save.mutate(
      { id: account?.id, input },
      {
        onSuccess: () => {
          toast.success(account ? 'Entegratör hesabı güncellendi' : 'Entegratör hesabı eklendi');
          onClose();
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} autoComplete="off" className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              {account ? 'Entegratör hesabını düzenle' : 'Entegratör hesabı ekle'}
            </DialogTitle>
            <DialogDescription>
              Kimlik bilgileri şifrelenerek saklanır ve bir daha gösterilmez.
              {account && ' Değiştirmek istemiyorsanız e-posta ve parolayı boş bırakın.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {!account && (
            <FormField id="provider" label="Entegratör" required>
              <NativeSelect
                id="provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value as ProviderCode)}
              >
                {Object.entries(PROVIDERS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          <FormField
            id="mode"
            label="Mod"
            required
            hint="Test modunda gerçek fatura kesilmez. Canlı modda kesilen fatura yasal belgedir."
          >
            <NativeSelect
              id="mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as AccountMode)}
            >
              <option value="test">Test</option>
              <option value="live">Canlı</option>
            </NativeSelect>
          </FormField>
          <FormField
            id="ei-email"
            label="Portal e-postası"
            required={!account}
            hint={account ? `Kayıtlı: ${account.credentials.email ?? '••••'}` : undefined}
          >
            <Input
              id="ei-email"
              type="email"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <FormField id="ei-password" label="Portal parolası" required={!account}>
            <Input
              id="ei-password"
              type="password"
              autoComplete="new-password"
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="prefix-earsiv" label="e-Arşiv serisi" hint="Örn. EAR">
              <Input
                id="prefix-earsiv"
                maxLength={3}
                value={prefixEarsiv}
                onChange={(e) => setPrefixEarsiv(e.target.value.toUpperCase())}
              />
            </FormField>
            <FormField id="prefix-efatura" label="e-Fatura serisi" hint="Örn. EFT">
              <Input
                id="prefix-efatura"
                maxLength={3}
                value={prefixEfatura}
                onChange={(e) => setPrefixEfatura(e.target.value.toUpperCase())}
              />
            </FormField>
          </div>
          {mode === 'live' && account?.mode !== 'live' && (
            <Alert>
              <AlertDescription>
                Canlı modda “Faturayı kes” gerçek fatura oluşturur ve aylık kotanızdan düşer.
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Vazgeç
            </Button>
            <Button type="submit" variant="brand" disabled={save.isPending}>
              Kaydet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CompanyEInvoicePage() {
  const { id: companyId } = useParams<{ id: string }>();
  const company = useCompany(companyId);
  const accounts = useEInvoiceAccounts(companyId);
  const save = useSaveEInvoiceAccount(companyId);
  const remove = useRemoveEInvoiceAccount(companyId);
  const test = useTestEInvoiceAccount(companyId);
  const [editing, setEditing] = useState<{ account?: EInvoiceAccount } | null>(null);
  const [toDelete, setToDelete] = useState<EInvoiceAccount | null>(null);

  if (accounts.error) {
    const forbidden = accounts.error instanceof ApiError && accounts.error.status === 403;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {forbidden
            ? 'e-Fatura ayarlarını yalnızca mağaza sahibi ve Admin yönetebilir.'
            : errorMessage(accounts.error)}
        </AlertDescription>
      </Alert>
    );
  }
  if (!accounts.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const toggle = (a: EInvoiceAccount) =>
    save.mutate(
      { id: a.id, input: { isActive: !a.isActive } },
      {
        onSuccess: () =>
          toast.success(a.isActive ? 'Hesap pasifleştirildi' : 'Hesap etkinleştirildi'),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const runTest = (a: EInvoiceAccount) =>
    test.mutate(a.id, {
      onSuccess: () => toast.success('Bağlantı başarılı'),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
        <Link href={`/companies/${companyId}`}>
          <ArrowLeft className="size-4" aria-hidden />
          {company.data?.legalName ?? 'Firma'}
        </Link>
      </Button>
      <PageHeader
        title="e-Fatura ayarları"
        description="Entegratör hesabı. Firma başına bir etkin hesap faturaları keser."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/e-invoices?company=${companyId}`}>
                <FileText className="size-4" aria-hidden />
                Faturalar
              </Link>
            </Button>
            <Button variant="brand" onClick={() => setEditing({})}>
              <Plus className="size-4" aria-hidden />
              Hesap ekle
            </Button>
          </>
        }
      />

      {accounts.data.length === 0 ? (
        <div className="rounded-xl border bg-card px-4 py-16 text-center shadow-xs">
          <Plug className="mx-auto size-10 text-brand-orange" aria-hidden />
          <p className="mt-3 font-medium text-brand-navy">Entegratör hesabı yok</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Fatura kesmek için entegratör portal bilgilerinizi ekleyin. Önce test modunda deneyin.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {accounts.data.map((a) => (
            <li key={a.id} className="rounded-xl border bg-card p-4 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{PROVIDERS[a.provider] ?? a.provider}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {a.credentials.email ?? '—'}
                    {a.prefixEarsiv && ` · e-Arşiv ${a.prefixEarsiv}`}
                    {a.prefixEfatura && ` · e-Fatura ${a.prefixEfatura}`}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Badge variant={a.mode === 'live' ? 'default' : 'secondary'}>
                    {MODE_LABEL[a.mode]}
                  </Badge>
                  <Badge variant={a.isActive ? 'outline' : 'secondary'}>
                    {a.isActive ? 'Etkin' : 'Pasif'}
                  </Badge>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={test.isPending}
                  onClick={() => runTest(a)}
                >
                  Bağlantıyı test et
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditing({ account: a })}>
                  <Pencil className="size-4" aria-hidden />
                  Düzenle
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={save.isPending}
                  onClick={() => toggle(a)}
                >
                  {a.isActive ? 'Pasifleştir' : 'Etkinleştir'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setToDelete(a)}>
                  <Trash2 className="size-4" aria-hidden />
                  Sil
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <AccountForm
          companyId={companyId}
          account={editing.account}
          onClose={() => setEditing(null)}
        />
      )}

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Entegratör hesabı silinsin mi?</DialogTitle>
            <DialogDescription>
              Kayıtlı kimlik bilgileri silinir. Kesilmiş faturalar etkilenmez.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>
              Vazgeç
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                toDelete &&
                remove.mutate(toDelete.id, {
                  onSuccess: () => {
                    toast.success('Entegratör hesabı silindi');
                    setToDelete(null);
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              Sil
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
