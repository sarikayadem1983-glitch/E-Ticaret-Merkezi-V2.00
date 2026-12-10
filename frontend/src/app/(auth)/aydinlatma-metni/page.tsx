import Link from 'next/link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  DATA_CONTROLLER,
  PRIVACY_NOTICE_DRAFT,
  PRIVACY_NOTICE_SECTIONS,
  PRIVACY_NOTICE_TITLE,
  PRIVACY_NOTICE_VERSION,
} from '@/lib/privacy-notice';

export const metadata = { title: PRIVACY_NOTICE_TITLE };

/** OPS-05: public KVKK privacy notice, linked from the registration form. */
export default function PrivacyNoticePage() {
  return (
    <article>
      <h1 className="text-2xl font-semibold text-brand-navy">
        {PRIVACY_NOTICE_TITLE}
      </h1>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Sürüm: {PRIVACY_NOTICE_VERSION}
      </p>
      {PRIVACY_NOTICE_DRAFT && (
        <Alert className="mt-4">
          <AlertDescription>
            Taslak metin: hukuki inceleme tamamlanmadan yayına alınmaz.
          </AlertDescription>
        </Alert>
      )}
      <dl className="mt-6 grid gap-x-4 gap-y-2 rounded-lg border p-4 text-sm sm:grid-cols-[max-content_1fr]">
        {[
          ['Veri sorumlusu', DATA_CONTROLLER.title],
          ['Vergi dairesi', DATA_CONTROLLER.taxOffice],
          ['Vergi numarası', DATA_CONTROLLER.taxNumber],
          ['Adres', DATA_CONTROLLER.address],
          ['E-posta', DATA_CONTROLLER.email],
          ['Platform', `${DATA_CONTROLLER.platform} (${DATA_CONTROLLER.domain})`],
        ].map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-medium text-brand-navy">{label}</dt>
            <dd className="text-muted-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {PRIVACY_NOTICE_SECTIONS.map((section) => (
        <section key={section.title} className="mt-6">
          <h2 className="font-semibold text-brand-navy">{section.title}</h2>
          {section.paragraphs.map((p) => (
            <p key={p} className="mt-2 text-sm leading-6 text-muted-foreground">
              {p}
            </p>
          ))}
        </section>
      ))}
      <p className="mt-8 text-center text-sm">
        <Link
          href="/register"
          className="font-medium text-brand-navy underline-offset-4 hover:underline"
        >
          Kayıt sayfasına dön
        </Link>
      </p>
    </article>
  );
}
