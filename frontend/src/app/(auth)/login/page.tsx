'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormField, fieldAria } from '@/components/form-field';
import { CaptchaWidget } from '@/components/captcha-widget';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, errorMessage, request } from '@/lib/api';
import { captchaConfig, isCaptchaError } from '@/lib/captcha';
import { hardNavigate } from '@/lib/navigation';

const schema = z.object({
  email: z.email('Geçerli bir email girin'),
  password: z.string().min(1, 'Şifre gerekli'),
});
type Values = z.infer<typeof schema>;

interface LoginResponseData {
  ok?: boolean;
  mfaRequired?: boolean;
  challengeToken?: string;
  methods?: string[];
}

/** Only same-app paths, so ?next= cannot send the user to another site. '/' opens the host's home (FKC-03). */
function safeNext(value: string | null): string {
  return value && /^\/(?!\/)[\w\-/]*$/.test(value) ? value : '/';
}

function LoginForm() {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  // USR-20: challengeToken lives strictly in memory, never in storage or logs.
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaSubmitting, setMfaSubmitting] = useState(false);
  // INF-15: the widget appears only after the backend asks for it.
  const [needsCaptcha, setNeedsCaptcha] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  const form = useForm<Values>({ resolver: zodResolver(schema) });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await request<{ data: LoginResponseData }>('/api/auth/login', {
        method: 'POST',
        body: captchaToken ? { ...values, captchaToken } : values,
      });
      if (res.data?.mfaRequired && res.data.challengeToken) {
        form.resetField('password');
        setChallengeToken(res.data.challengeToken);
        setMfaCode('');
        return;
      }
      hardNavigate(safeNext(params.get('next')));
    } catch (e) {
      if (captchaConfig && e instanceof ApiError && isCaptchaError(e.code)) {
        setNeedsCaptcha(true);
        setCaptchaToken(null);
        setCaptchaReset((n) => n + 1);
      }
      setError(errorMessage(e));
    }
  });

  async function onSubmitMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken || mfaCode.trim().length < 6) return;
    setError(null);
    setMfaSubmitting(true);
    try {
      await request('/api/auth/login/2fa', {
        method: 'POST',
        body: { challengeToken, code: mfaCode.trim() },
      });
      setChallengeToken(null);
      setMfaCode('');
      hardNavigate(safeNext(params.get('next')));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setMfaSubmitting(false);
    }
  }

  if (challengeToken) {
    return (
      <form key="mfa-step" onSubmit={onSubmitMfa} noValidate className="space-y-5">
        <div className="flex items-start gap-2.5 rounded-lg border bg-muted/40 p-3 text-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-navy" />
          <p className="text-muted-foreground">
            Hesabınız iki adımlı doğrulama ile korunuyor. Doğrulama uygulamanızdaki
            6 haneli kodu veya tek kullanımlık kurtarma kodunuzu (<code>XXXX-XXXX</code>) girin.
          </p>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <FormField id="mfa-code" label="Doğrulama veya kurtarma kodu">
          <Input
            id="mfa-code"
            type="text"
            inputMode="text"
            autoComplete="one-time-code"
            autoFocus
            placeholder="123456 veya XXXX-XXXX"
            maxLength={32}
            className="h-10 font-mono tracking-wider"
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value)}
          />
        </FormField>

        <Button
          type="submit"
          variant="brand"
          className="h-10 w-full"
          disabled={mfaSubmitting || mfaCode.trim().length < 6}
        >
          {mfaSubmitting && <Loader2 className="size-4 animate-spin" />}
          Doğrula ve giriş yap
        </Button>

        <Button
          type="button"
          variant="ghost"
          className="w-full"
          disabled={mfaSubmitting}
          onClick={() => {
            setChallengeToken(null);
            setMfaCode('');
            setError(null);
          }}
        >
          <ArrowLeft className="mr-1.5 size-4" />
          Giriş ekranına dön
        </Button>
      </form>
    );
  }

  return (
    <form key="credentials-step" onSubmit={onSubmit} noValidate className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FormField id="email" label="Email" error={errors.email?.message}>
        <Input
          {...fieldAria('email', errors.email?.message)}
          type="email"
          autoComplete="email"
          autoFocus
          className="h-10"
          {...form.register('email')}
        />
      </FormField>
      <FormField id="password" label="Şifre" error={errors.password?.message}>
        <Input
          {...fieldAria('password', errors.password?.message)}
          type="password"
          autoComplete="current-password"
          className="h-10"
          {...form.register('password')}
        />
      </FormField>
      <p className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="text-muted-foreground hover:text-foreground hover:underline">
          Şifremi unuttum
        </Link>
      </p>
      {needsCaptcha && captchaConfig && (
        <CaptchaWidget
          config={captchaConfig}
          onToken={setCaptchaToken}
          resetKey={captchaReset}
        />
      )}
      <Button
        type="submit"
        variant="brand"
        className="h-10 w-full"
        disabled={isSubmitting || (needsCaptcha && !captchaToken)}
      >
        {isSubmitting && <Loader2 className="size-4 animate-spin" />}
        Giriş yap
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold text-brand-navy">Giriş yap</h1>
      <p className="mt-1.5 mb-8 text-sm text-muted-foreground">
        Hesabınıza giriş yaparak yönetim paneline ulaşın.
      </p>
      <Suspense>
        <LoginForm />
      </Suspense>
      <p className="mt-8 text-center text-sm text-muted-foreground">
        Hesabınız yok mu?{' '}
        <Link
          href="/register"
          className="font-medium text-brand-navy underline-offset-4 hover:underline"
        >
          Mağazanızı oluşturun
        </Link>
      </p>
    </>
  );
}
