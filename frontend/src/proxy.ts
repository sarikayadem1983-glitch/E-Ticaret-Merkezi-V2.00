import { type NextRequest, NextResponse } from 'next/server';
import { captchaConfig } from '@/lib/captcha';
import { buildCspHeader, generateCspNonce } from '@/lib/csp';
import { isPageInScope, SCOPE_HOME, scopeForRequestHost } from '@/lib/product-scope';

const PUBLIC_PAGES = new Set([
  '/login',
  '/register',
  '/forgot-password',
  // OPS-05: the privacy notice must be readable before registering.
  '/aydinlatma-metni',
  // OPS-04: has its own sign-in; data comes only from /api/platform with its own cookie.
  '/platform',
]);
/** Token links from e-mails (USR-19) and invitations: open without a session. */
const PUBLIC_PREFIXES = ['/invite/', '/reset-password/', '/verify-email/'];

/**
 * Page-level redirect + per-request nonce-based CSP (INF-16).
 * No session cookie means the sign-in page; every data request is still checked
 * by the BFF and the backend, so a forged cookie only shows an empty shell.
 */
export function proxy(req: NextRequest) {
  const isDev = process.env.NODE_ENV !== 'production';
  const nonce = generateCspNonce();
  const csp = buildCspHeader({
    nonce,
    isDev,
    storageEndpoint: process.env.STORAGE_ENDPOINT,
    captchaProvider: captchaConfig?.provider,
  });

  const name = isDev ? 'tm_sid' : '__Host-tm_sid';
  const hasSession = req.cookies.has(name);
  const { pathname } = req.nextUrl;
  // Token links work without a session; a token never goes into ?next=.
  const isPublic =
    PUBLIC_PAGES.has(pathname) ||
    PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));

  if (!hasSession && !isPublic) {
    const url = new URL('/login', req.url);
    if (pathname !== '/') url.searchParams.set('next', pathname);
    const res = NextResponse.redirect(url);
    res.headers.set('Content-Security-Policy', csp);
    return res;
  }
  // FKC-03: the host picks the product view; the backend still checks the subscription.
  const scope = scopeForRequestHost(req.headers.get('host') ?? req.nextUrl.host);
  if (pathname === '/' || (!isPublic && !isPageInScope(scope, pathname))) {
    const res = NextResponse.redirect(new URL(SCOPE_HOME[scope], req.url));
    res.headers.set('Content-Security-Policy', csp);
    return res;
  }

  // Forward nonce + CSP on request headers so Next.js automatically attaches the nonce
  // to its generated inline bootstrap scripts during SSR.
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico|webp)$).*)',
  ],
};
