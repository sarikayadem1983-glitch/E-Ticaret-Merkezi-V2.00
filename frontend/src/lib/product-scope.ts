/**
 * FKC-03: which product's view a host opens. View only — the backend decides
 * access from the subscription on every request (ProductGuard), so a forged
 * Host header changes nothing but the menu and branding.
 */
export type ProductScope = 'pazarvision' | 'faturakes';

export const DEFAULT_FATURAKES_HOSTS = ['faturakes.pazarvision.com.tr'];

/** `FATURAKES_HOSTS`: comma separated; empty or unset means the default list. */
export function parseHosts(raw: string | undefined): string[] {
  const hosts = (raw ?? '')
    .split(',')
    .map((h) => normalizeHost(h))
    .filter((h) => h !== '');
  return hosts.length ? hosts : DEFAULT_FATURAKES_HOSTS;
}

function normalizeHost(host: string): string {
  const h = host.trim().toLowerCase();
  // Drop the port; IPv6 literals keep their brackets.
  return h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0];
}

export function scopeForHost(
  host: string | null | undefined,
  faturakesHosts: string[] = DEFAULT_FATURAKES_HOSTS,
): ProductScope {
  if (!host) return 'pazarvision';
  return faturakesHosts.includes(normalizeHost(host)) ? 'faturakes' : 'pazarvision';
}

/** Server side only: reads FATURAKES_HOSTS from the environment. */
export function scopeForRequestHost(host: string | null | undefined): ProductScope {
  return scopeForHost(host, parseHosts(process.env.FATURAKES_HOSTS));
}

export const SCOPE_HOME: Record<ProductScope, string> = {
  pazarvision: '/dashboard',
  faturakes: '/e-invoices',
};

/** Signed-in pages the FaturaKes view opens; the rest redirect to its home. */
const FATURAKES_PAGES = ['/e-invoices', '/companies', '/users', '/plan', '/profile', '/support-access'];

export function isPageInScope(scope: ProductScope, pathname: string): boolean {
  if (scope === 'pazarvision') return true;
  return FATURAKES_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export interface Brand {
  name: string;
  tagline: string;
  mark: string;
  description: string;
}

export const BRANDS: Record<ProductScope, Brand> = {
  pazarvision: {
    name: 'E-Ticaret Merkezi V2.00',
    tagline: 'Yönetim Paneli',
    mark: 'EM',
    description: 'E-ticaret yönetim platformu',
  },
  faturakes: {
    name: 'FaturaKes Cloud',
    tagline: 'e-Fatura Paneli',
    mark: 'FK',
    description: 'Pazaryeri siparişleri için bulut e-Fatura / e-Arşiv',
  },
};

/** Subscribed products as the plan endpoint returns them. */
export interface ProductAccess {
  pazarvision: boolean;
  faturakes: unknown;
}

/**
 * Menu scope: the host's view, narrowed by the subscription — a FaturaKes-only
 * account sees the FaturaKes menu on any host, since every other page is 403.
 */
export function menuScope(host: ProductScope, products: ProductAccess | undefined): ProductScope {
  if (host === 'faturakes') return 'faturakes';
  if (products && !products.pazarvision && products.faturakes) return 'faturakes';
  return 'pazarvision';
}
