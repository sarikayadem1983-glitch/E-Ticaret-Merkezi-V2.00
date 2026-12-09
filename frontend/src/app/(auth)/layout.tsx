import { Building2, FileText, ShieldCheck, TrendingUp, Users } from 'lucide-react';
import { headers } from 'next/headers';
import { BrandLogo } from '@/components/brand-logo';
import { scopeForRequestHost } from '@/lib/product-scope';

const PAZARVISION_POINTS = [
  { icon: Building2, text: 'Tüm firmalarınızı tek panelden yönetin' },
  {
    icon: TrendingUp,
    text: 'Sipariş ve stok tek panelde, pazaryeri modülleri yolda',
  },
  { icon: ShieldCheck, text: 'Kurumsal güvenlik ve işlem kaydı' },
];

/** FKC-03: FaturaKes host copy. */
const FATURAKES_POINTS = [
  {
    icon: FileText,
    text: 'Pazaryeri siparişlerinizi e-Fatura / e-Arşiv olarak kesin',
  },
  {
    icon: Users,
    text: 'Kesilen fatura tüm kullanıcılarda görünür, çift fatura engellenir',
  },
  { icon: ShieldCheck, text: 'Entegratör bilgileriniz şifreli saklanır' },
];

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const faturakes = scopeForRequestHost((await headers()).get('host')) === 'faturakes';
  const points = faturakes ? FATURAKES_POINTS : PAZARVISION_POINTS;
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-brand-navy p-12 text-white lg:flex lg:flex-col">
        <div
          aria-hidden
          className="absolute -top-32 -right-32 size-96 rounded-full bg-brand-orange/10 blur-3xl"
        />
        <div
          aria-hidden
          className="absolute -bottom-40 -left-20 size-96 rounded-full bg-white/5 blur-2xl"
        />
        <BrandLogo inverted className="relative" />
        <div className="relative mt-auto max-w-md">
          <h2 className="text-3xl leading-tight font-semibold">
            {faturakes ? 'Faturalarınız' : 'E-ticaret operasyonunuz'}{' '}
            <span className="text-brand-orange">
              {faturakes ? 'bulutta, tek kayıtta.' : 'tek merkezde.'}
            </span>
          </h2>
          <ul className="mt-8 space-y-4">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-white/85">
                <span className="grid size-9 place-items-center rounded-lg bg-white/10">
                  <Icon className="size-4.5 text-brand-orange" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
      </section>
      <main className="flex items-center justify-center bg-white px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <BrandLogo className="mb-10 lg:hidden" />
          {children}
        </div>
      </main>
    </div>
  );
}
