'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { bff, errorMessage } from '@/lib/api';

interface TwoFactorStatusData {
  enabled: boolean;
  verifiedAt: string | null;
  remainingRecoveryCodes: number;
  tenantRequire2faForAdmins: boolean;
  requiredByPolicy: boolean;
}

interface TwoFactorSetupData {
  secret: string;
  otpauthUrl: string;
}

interface TwoFactorConfirmData {
  enabled: boolean;
  recoveryCodes: string[];
}

interface TwoFactorSectionProps {
  canManageUsers: boolean;
}

const TWO_FACTOR_KEY = ['auth', '2fa', 'status'] as const;

export function TwoFactorSection({ canManageUsers }: TwoFactorSectionProps) {
  const qc = useQueryClient();

  // Sensitive enrollment & one-time recovery codes stay in React memory only, never persisted or logged.
  const [setupData, setSetupData] = useState<TwoFactorSetupData | null>(null);
  const [confirmCode, setConfirmCode] = useState('');
  const [oneTimeRecoveryCodes, setOneTimeRecoveryCodes] = useState<string[] | null>(
    null,
  );

  const [regenPassword, setRegenPassword] = useState('');
  const [regenCode, setRegenCode] = useState('');

  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: TWO_FACTOR_KEY,
    queryFn: () => bff<{ data: TwoFactorStatusData }>('auth/2fa/status'),
    select: (r) => r.data,
  });

  const setupMutation = useMutation({
    mutationFn: () =>
      bff<{ data: TwoFactorSetupData }>('auth/2fa/setup', {
        method: 'POST',
        body: { password: setupPassword },
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setOneTimeRecoveryCodes(null);
      setSetupData(data);
      setSetupPassword('');
      setConfirmCode('');
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      bff<{ data: TwoFactorConfirmData }>('auth/2fa/confirm', {
        method: 'POST',
        body: { code: confirmCode.trim() },
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      setSetupData(null);
      setupMutation.reset();
      setConfirmCode('');
      setOneTimeRecoveryCodes(data.recoveryCodes);
      toast.success('İki adımlı doğrulama aktifleştirildi');
      void qc.invalidateQueries({ queryKey: TWO_FACTOR_KEY });
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const regenerateMutation = useMutation({
    mutationFn: () =>
      bff<{ data: { recoveryCodes: string[] } }>(
        'auth/2fa/recovery-codes/regenerate',
        {
          method: 'POST',
          body: { password: regenPassword, code: regenCode.trim() },
        },
      ),
    onSuccess: ({ data }) => {
      setActionError(null);
      setRegenPassword('');
      setRegenCode('');
      setOneTimeRecoveryCodes(data.recoveryCodes);
      toast.success('Yeni kurtarma kodları üretildi (eski kodlar geçersiz)');
      void qc.invalidateQueries({ queryKey: TWO_FACTOR_KEY });
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const disableMutation = useMutation({
    mutationFn: () =>
      bff<{ data: { enabled: boolean } }>('auth/2fa/disable', {
        method: 'POST',
        body: { password: disablePassword, code: disableCode.trim() },
      }),
    onSuccess: () => {
      setActionError(null);
      setDisablePassword('');
      setDisableCode('');
      setOneTimeRecoveryCodes(null);
      setSetupData(null);
      setupMutation.reset();
      confirmMutation.reset();
      regenerateMutation.reset();
      toast.success('İki adımlı doğrulama kapatıldı');
      void qc.invalidateQueries({ queryKey: TWO_FACTOR_KEY });
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const policyMutation = useMutation({
    mutationFn: (require2faForAdmins: boolean) =>
      bff<{ data: { require2faForAdmins: boolean } }>('auth/2fa/policy', {
        method: 'PATCH',
        body: { require2faForAdmins },
      }),
    onSuccess: ({ data }) => {
      setActionError(null);
      toast.success(
        data.require2faForAdmins
          ? 'Yönetici 2FA zorunluluğu açıldı'
          : 'Yönetici 2FA zorunluluğu kapatıldı',
      );
      void qc.invalidateQueries({ queryKey: TWO_FACTOR_KEY });
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} panoya kopyalandı`);
    } catch {
      toast.error('Panoya kopyalanamadı');
    }
  }

  const st = statusQuery.data;

  return (
    <section className="rounded-xl border bg-card shadow-xs lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-5 text-brand-navy" />
          <h2 className="font-semibold text-brand-navy">
            İki Adımlı Doğrulama (2FA)
          </h2>
        </div>
        {st && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={
                st.enabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-700'
              }
            >
              {st.enabled ? 'Aktif' : 'Kapalı'}
            </Badge>
            {st.requiredByPolicy && (
              <Badge
                variant="outline"
                className="border-amber-200 bg-amber-50 text-amber-800"
              >
                Yönetici politikası gereği zorunlu
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="space-y-5 p-5">
        {actionError && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}

        {/* One-time recovery codes banner — shown ONLY immediately after confirm/regenerate */}
        {oneTimeRecoveryCodes && (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-amber-950">
                <KeyRound className="size-4" />
                Tek Kullanımlık Kurtarma Kodlarınız (Yalnızca Şimdi Gösterilir)
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void copyText(
                      oneTimeRecoveryCodes.join('\n'),
                      'Kurtarma kodları',
                    )
                  }
                >
                  <Copy className="mr-1.5 size-3.5" />
                  Tümünü kopyala
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setOneTimeRecoveryCodes(null);
                    confirmMutation.reset();
                    regenerateMutation.reset();
                  }}
                >
                  Kaydettim, kapat
                </Button>
              </div>
            </div>
            <p className="text-xs text-amber-900">
              Bu kodları güvenli bir yerde saklayın. Bu kutu kapatıldığında veya sayfa
              yenilendiğinde bir daha görüntülenemez; her kod yalnızca bir kez kullanılabilir.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {oneTimeRecoveryCodes.map((code) => (
                <code
                  key={code}
                  className="rounded border border-amber-200 bg-white px-2.5 py-1.5 text-center font-mono text-xs font-semibold text-amber-950"
                >
                  {code}
                </code>
              ))}
            </div>
          </div>
        )}

        {statusQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : statusQuery.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(statusQuery.error)}</AlertDescription>
          </Alert>
        ) : !st?.enabled ? (
          /* 2FA Disabled — Setup & Confirm Flow */
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Google Authenticator, Authy veya 1Password gibi bir doğrulama uygulaması
              ile hesabınıza ikinci bir güvenlik katmanı ekleyin.
            </p>

            {!setupData ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setupMutation.mutate();
                }}
              >
                <label className="space-y-1 text-sm">
                  <span className="block font-medium">Parolanız</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    className="h-9 rounded-md border bg-background px-3"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                  />
                </label>
                <Button type="submit" disabled={setupMutation.isPending || !setupPassword}>
                  <ShieldCheck className="mr-1.5 size-4" />
                  {setupMutation.isPending
                    ? 'Hazırlanıyor…'
                    : '2FA Kurulumunu Başlat'}
                </Button>
              </form>
            ) : (
              <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
                <div className="space-y-2">
                  <p className="text-sm font-medium">
                    1. Doğrulama uygulamanıza aşağıdaki anahtarı ekleyin:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="totp-setup-secret"
                      className="rounded border bg-background px-3 py-1.5 font-mono text-sm tracking-wider"
                    >
                      {setupData.secret}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void copyText(setupData.secret, 'Kurulum anahtarı')
                      }
                    >
                      <Copy className="mr-1.5 size-3.5" />
                      Anahtarı kopyala
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void copyText(setupData.otpauthUrl, 'otpauth bağlantısı')
                      }
                    >
                      <Copy className="mr-1.5 size-3.5" />
                      otpauth:// kopyala
                    </Button>
                  </div>
                </div>

                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    confirmMutation.mutate();
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="totp-confirm-code">
                      2. Uygulamadaki 6 haneli doğrulama kodu
                    </Label>
                    <Input
                      id="totp-confirm-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      maxLength={16}
                      className="w-48 font-mono tracking-widest"
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value)}
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={
                      confirmMutation.isPending || confirmCode.trim().length < 6
                    }
                  >
                    <CheckCircle2 className="mr-1.5 size-4" />
                    {confirmMutation.isPending
                      ? 'Doğrulanıyor…'
                      : 'Onayla ve Aktifleştir'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setSetupData(null);
                      setupMutation.reset();
                      setConfirmCode('');
                      setActionError(null);
                    }}
                  >
                    Vazgeç
                  </Button>
                </form>
              </div>
            )}
          </div>
        ) : (
          /* 2FA Enabled — Status, Regenerate Recovery Codes, Disable */
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
              <span>
                Kalan kurtarma kodu:{' '}
                <strong className="text-foreground">
                  {st.remainingRecoveryCodes}
                </strong>
              </span>
              {st.verifiedAt && (
                <span>
                  Aktifleştirme:{' '}
                  {new Intl.DateTimeFormat('tr-TR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  }).format(new Date(st.verifiedAt))}
                </span>
              )}
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              {/* Regenerate recovery codes */}
              <form
                className="space-y-3 rounded-lg border p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  regenerateMutation.mutate();
                }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <RefreshCw className="size-4 text-brand-navy" />
                  Kurtarma Kodlarını Yenile
                </div>
                <p className="text-xs text-muted-foreground">
                  10 yeni kurtarma kodu üretir ve önceki tüm kodları geçersiz kılar.
                  (Yalnız 6 haneli TOTP kodu kabul edilir.)
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="regen-password">Mevcut parola</Label>
                  <Input
                    id="regen-password"
                    type="password"
                    autoComplete="current-password"
                    value={regenPassword}
                    onChange={(e) => setRegenPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="regen-code">6 haneli TOTP kodu</Label>
                  <Input
                    id="regen-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    className="font-mono"
                    value={regenCode}
                    onChange={(e) => setRegenCode(e.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={
                    regenerateMutation.isPending ||
                    !regenPassword ||
                    regenCode.trim().length < 6
                  }
                >
                  {regenerateMutation.isPending
                    ? 'Üretiliyor…'
                    : 'Kodları Yenile'}
                </Button>
              </form>

              {/* Disable 2FA */}
              <form
                className="space-y-3 rounded-lg border p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  disableMutation.mutate();
                }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
                  <ShieldOff className="size-4" />
                  İki Adımlı Doğrulamayı Kapat
                </div>
                <p className="text-xs text-muted-foreground">
                  {st.requiredByPolicy
                    ? 'Mağaza yönetici politikası aktif olduğu için 2FA kapatılamaz.'
                    : 'Kapatmak için parolanızı ve geçerli bir TOTP veya kurtarma kodunu girin.'}
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="disable-password">Mevcut parola</Label>
                  <Input
                    id="disable-password"
                    type="password"
                    autoComplete="current-password"
                    value={disablePassword}
                    onChange={(e) => setDisablePassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="disable-code">TOTP veya kurtarma kodu</Label>
                  <Input
                    id="disable-code"
                    type="text"
                    autoComplete="one-time-code"
                    placeholder="123456 veya XXXX-XXXX"
                    className="font-mono"
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  variant="destructive"
                  size="sm"
                  disabled={
                    st.requiredByPolicy ||
                    disableMutation.isPending ||
                    !disablePassword ||
                    disableCode.trim().length < 6
                  }
                >
                  {disableMutation.isPending
                    ? 'Kapatılıyor…'
                    : '2FA Kapat'}
                </Button>
              </form>
            </div>
          </div>
        )}

        {/* Tenant Admin 2FA Policy (visible only to users:manage) */}
        {canManageUsers && st && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div>
              <div className="text-sm font-semibold text-brand-navy">
                Mağaza Yönetici 2FA Zorunluluğu Politikası
              </div>
              <p className="text-xs text-muted-foreground">
                Açıldığında bu mağazadaki sahip ve yönetici hesapları 2FA korumalarını
                kapatamaz. (Varsayılan kapalıdır; açmak için önce kendi 2FA kurulumunuz aktif olmalıdır.)
              </p>
            </div>
            <Button
              type="button"
              variant={st.tenantRequire2faForAdmins ? 'outline' : 'default'}
              size="sm"
              disabled={policyMutation.isPending}
              onClick={() =>
                policyMutation.mutate(!st.tenantRequire2faForAdmins)
              }
            >
              {policyMutation.isPending
                ? 'Güncelleniyor…'
                : st.tenantRequire2faForAdmins
                  ? 'Zorunluluğu Kapat'
                  : 'Yöneticiler İçin Zorunlu Kıl'}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
