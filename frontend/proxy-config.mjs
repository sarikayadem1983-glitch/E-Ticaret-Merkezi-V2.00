import proxyaddr from 'proxy-addr';

const NAMED_SUBNETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** Headers a client must never be able to spoof; server.mjs strips and rebuilds trusted ones. */
export const SPOOFABLE_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-real-ip',
  'forwarded',
  'x-tm-client-ip',
  'x-tm-proto',
];

/**
 * INF-17: parses and validates BFF_TRUST_PROXY.
 * Explicit proxy IPs/CIDRs or named subnets only — never `true` or hop counts.
 * In production, an empty or `false` value is refused (fail-closed) so Caddy
 * traffic cannot be misclassified as plain HTTP or untrusted.
 */
export function parseTrustedProxies(value, { production = false } = {}) {
  const entries = (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (entries.length === 0 || (entries.length === 1 && entries[0] === 'false')) {
    if (production) {
      throw new Error(
        "Production'da BFF_TRUST_PROXY zorunludur; proxy IP/CIDR listesi veya loopback/linklocal/uniquelocal kullanın",
      );
    }
    return [];
  }

  for (const entry of entries) {
    if (entry === 'true' || /^\d+$/.test(entry)) {
      throw new Error(
        `BFF_TRUST_PROXY='${entry}' güvenli değil; proxy IP/CIDR listesi veya loopback/linklocal/uniquelocal kullanın`,
      );
    }
  }

  try {
    proxyaddr.compile(entries.filter((e) => !NAMED_SUBNETS.has(e)));
  } catch (error) {
    throw new Error(`BFF_TRUST_PROXY geçersiz: ${error.message}`);
  }

  return entries;
}

/**
 * Collects canonical allowed hostnames (including non-default ports) from
 * APP_ORIGIN and APP_EXTRA_ORIGINS for safe production HTTP->HTTPS redirects.
 */
export function parseAllowedRedirectHosts(env) {
  const raw = [env.APP_ORIGIN, ...(env.APP_EXTRA_ORIGINS ?? '').split(',')]
    .map((s) => (s ?? '').trim())
    .filter(Boolean);
  const hosts = new Set();
  for (const item of raw) {
    try {
      const u = new URL(item);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        hosts.add(u.host.toLowerCase());
      }
    } catch {
      // Ignore malformed entries here; app startup validates origins separately.
    }
  }
  return hosts;
}

/**
 * INF-17: builds an HTTPS redirect target only for allowlisted hosts and safe
 * relative paths, preventing Host-header and protocol-relative open redirects.
 * Returns null if the Host header is not in the allowlist.
 */
export function resolveSafeHttpsRedirect(rawHost, rawUrl, allowedHosts) {
  const host = String(rawHost ?? '').trim().toLowerCase();
  if (!host || !allowedHosts.has(host)) {
    return null;
  }

  let path = String(rawUrl ?? '/');
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\r') ||
    path.includes('\n') ||
    path.includes('\\')
  ) {
    path = '/';
  }

  return `https://${host}${path}`;
}

/**
 * Resolves the real client IP and effective protocol using the compiled
 * proxy-addr trust predicate. X-Forwarded-Proto is honoured only when the
 * immediate socket peer is a trusted proxy.
 */
export function resolveClientMeta(req, trust) {
  const clientIp = proxyaddr(req, trust);
  const fromTrustedProxy = trust(req.socket?.remoteAddress ?? '', 0);
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = req.socket?.encrypted
    ? 'https'
    : fromTrustedProxy && forwardedProto === 'https'
      ? 'https'
      : 'http';

  return { clientIp, fromTrustedProxy, proto };
}
