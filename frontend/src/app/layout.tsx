import type { Metadata } from 'next';
import { IBM_Plex_Sans, JetBrains_Mono } from 'next/font/google';
import { headers } from 'next/headers';
import { ProductScopeProvider } from '@/components/product-scope-provider';
import { BRANDS, scopeForRequestHost } from '@/lib/product-scope';
import './globals.css';
import { Providers } from './providers';

/** Tüm panel tek yazı tipi: 0/O ve 1/l/I ayrılır, rakamlar eşit genişliktedir (SKU, sipariş no, tutar). */
const plex = IBM_Plex_Sans({
  variable: '--font-plex',
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
});

const jetbrains = JetBrains_Mono({
  variable: '--font-jetbrains',
  subsets: ['latin', 'latin-ext'],
});

/** FKC-03: the host picks the product view (branding, menu, home page). */
async function requestScope() {
  return scopeForRequestHost((await headers()).get('host'));
}

export async function generateMetadata(): Promise<Metadata> {
  const brand = BRANDS[await requestScope()];
  return {
    title: { default: brand.name, template: `%s · ${brand.name}` },
    description: brand.description,
  };
}

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const scope = await requestScope();
  return (
    <html
      lang="tr"
      className={`${plex.variable} ${jetbrains.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <ProductScopeProvider scope={scope}>
          <Providers>{children}</Providers>
        </ProductScopeProvider>
      </body>
    </html>
  );
}
