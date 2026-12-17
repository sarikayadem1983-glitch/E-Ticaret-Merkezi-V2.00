'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormField, fieldAria } from '@/components/form-field';
import { CaptchaWidget } from '@/components/captcha-widget';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ApiError, errorMessage, request } from '@/lib/api';
import { captchaConfig } from '@/lib/captcha';
import { PRIVACY_NOTICE_VERSION } from '@/lib/privacy-notice';

const schema = z.object({
  tenantName: z.string().trim().min(2, 'En az 2 karakter').max(100),
  tenantSlug: z
    .string()
    .trim()
    .min(3, 'En az 3 karakter')
    .max(50)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Küçük harf, rakam ve tire kullanın'),
  name: z.string().trim().min(2, 'En az 2 karakter').max(100),
  email: z.email('Geçerli bir email girin'),
  password: z.string().min(8, 'En az 8 karakter').max(128),
  // OPS-05: the privacy notice must be read and accepted to register.
  privacyAccepted: z.literal(true, {
    error: 'Devam etmek için aydınlatma metnini okuyup onaylayın',
  }),
});
type Values = z.infer<typeof schema>;

const FIELDS: {
  name: Exclude<keyof Values, 'privacyAccepted'>;
  label: string;
  type?: string;
  autoComplete?: string;
  hint?: string;
}[] = [
  { name: 'tenantName', label: 'Mağaza adı', autoComplete: 'organization' },
  {
    name: 'tenantSlug',
    label: 'Mağaza kısa adı',
    hint: 'Örn. ornek-magaza',
  },
  { name: 'name', label: 'Ad soyad', autoComplete: 'name' },
  { name: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  {
    name: 'password',
    label: 'Şifre',
    type: 'password',
    autoComplete: 'new-password',
    hint: 'En az 8 karakter',
  },
];

export default function RegisterPage() {
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { privacyAccepted: false as unknown as true },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const { tenantName, tenantSlug, name, email, password } = values;
      await request('/api/auth/register', {
        method: 'POST',
        body: {
          tenantName,
          tenantSlug,
          name,
          email,
          password,
          privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
          ...(captchaToken ? { captchaToken } : {}),
        },
      });
      setSentTo(values.email);
    } catch (e) {
      if (e instanceof ApiError) {
        for (const d of e.details) {
          if (d.field === 'privacyNoticeVersion') {
            form.setError('privacyAccepted', { message: d.message });
          } else if (d.field in schema.shape) {
            form.setError(d.field as keyof Values, { message: d.message });
          }
        }
      }
      if (captchaConfig) {
        setCaptchaToken(null);
        setCaptchaReset((n) => n + 1);
      }
      setError(errorMessage(e));
    }
  });

  // INF-20: the same screen whether the address was new or already had an account.
  if (sentTo) {
    return (
      <div role="status">
        <MailCheck className="size-10 text-brand-navy" aria-hidden />
        <h1 className="mt-4 text-2xl font-semibold text-brand-navy">
          E-postanızı kontrol edin
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{sentTo}</span> adresine
          bir e-posta gönderdik. Hesabınız yeni oluşturulduysa e-postadaki
          bağlantıyla adresinizi doğrulayın, sonra giriş yapın. Bu adresin zaten
          bir hesabı varsa e-postada giriş ve şifre sıfırlama bağlantıları var.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Seçtiğiniz mağaza kısa adı doluysa sonuna bir sayı eklenir; mağaza
          adresinizi giriş yaptıktan sonra görürsünüz.
        </p>
        <Button asChild variant="brand" className="mt-8 h-10 w-full">
          <Link href="/login">Giriş sayfasına git</Link>
        </Button>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold text-brand-navy">
        Mağazanızı oluşturun
      </h1>
      <p className="mt-1.5 mb-8 text-sm text-muted-foreground">
        Hesabınız oluşturulur; e-postanızı doğruladıktan sonra mağaza sahibi
        olarak giriş yaparsınız.
      </p>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {FIELDS.map((f) => (
          <FormField
            key={f.name}
            id={f.name}
            label={f.label}
            hint={f.hint}
            error={errors[f.name]?.message}
          >
            <Input
              {...fieldAria(f.name, errors[f.name]?.message)}
              type={f.type ?? 'text'}
              autoComplete={f.autoComplete}
              className="h-10"
              {...form.register(f.name)}
            />
          </FormField>
        ))}
        <div>
          <div className="flex items-start gap-3">
            <Controller
              control={form.control}
              name="privacyAccepted"
              render={({ field }) => (
                <Checkbox
                  id="privacyAccepted"
                  className="mt-0.5"
                  checked={field.value === true}
                  onCheckedChange={(v) => field.onChange(v === true)}
                  onBlur={field.onBlur}
                  aria-invalid={!!errors.privacyAccepted}
                  aria-describedby={
                    errors.privacyAccepted ? 'privacyAccepted-error' : undefined
                  }
                />
              )}
            />
            <label htmlFor="privacyAccepted" className="text-sm leading-5">
              <Link
                href="/aydinlatma-metni"
                target="_blank"
                rel="noopener"
                className="font-medium text-brand-navy underline underline-offset-4"
              >
                KVKK Aydınlatma Metni
              </Link>
              &apos;ni okudum ve kişisel verilerimin bu metinde açıklandığı
              şekilde işlenmesini anladım.
            </label>
          </div>
          {errors.privacyAccepted && (
            <p
              id="privacyAccepted-error"
              role="alert"
              className="mt-1.5 text-xs text-destructive"
            >
              {errors.privacyAccepted.message}
            </p>
          )}
        </div>
        {captchaConfig && (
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
          disabled={isSubmitting || (!!captchaConfig && !captchaToken)}
        >
          {isSubmitting && <Loader2 className="size-4 animate-spin" />}
          Hesap oluştur
        </Button>
      </form>
      <p className="mt-8 text-center text-sm text-muted-foreground">
        Zaten hesabınız var mı?{' '}
        <Link
          href="/login"
          className="font-medium text-brand-navy underline-offset-4 hover:underline"
        >
          Giriş yapın
        </Link>
      </p>
    </>
  );
}
