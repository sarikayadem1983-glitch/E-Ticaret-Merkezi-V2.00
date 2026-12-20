import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { headers } from 'next/headers';
import { ProductScopeProvider } from '@/components/product-scope-provider';
import { BRANDS, scopeForRequestHost } from '@/lib/product-scope';
import './globals.css';
import { Providers } from './providers';

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin', 'latin-ext'],
});

const jakarta = Plus_Jakarta_Sans({
  variable: '--font-jakarta',
  subsets: ['latin', 'latin-ext'],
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
      className={`${inter.variable} ${jakarta.variable} ${jetbrains.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <ProductScopeProvider scope={scope}>
          <Providers>{children}</Providers>
        </ProductScopeProvider>
      </body>
    </html>
  );
}
