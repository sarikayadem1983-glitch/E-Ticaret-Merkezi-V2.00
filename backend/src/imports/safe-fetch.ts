import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * IMP-03: downloads a text file from an address a user typed. The server makes
 * the request, so it must never reach anything that is not on the public
 * internet: https on port 443 only, every resolved address must be public (the
 * check runs inside the connection's own lookup, so the name cannot change
 * between check and use), no redirects, bounded size and time.
 */
export class SafeFetchError extends Error {
  constructor(
    readonly code:
      'URL_NOT_ALLOWED' | 'URL_UNREACHABLE' | 'URL_TOO_LARGE' | 'URL_NOT_CSV',
  ) {
    super(code);
  }
}

const TIMEOUT_MS = 10_000;

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
// IPv6: only global unicast is allowed, minus tunnels that embed IPv4 and documentation.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
blockedV6.addSubnet('2001::', 32, 'ipv6');
blockedV6.addSubnet('2001:db8::', 32, 'ipv6');
blockedV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) {
    return globalV6.check(ip, 'ipv6') && !blockedV6.check(ip, 'ipv6');
  }
  return false;
}

export function parsePublicHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError('URL_NOT_ALLOWED');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    // A literal address skips the lookup below, so it is checked here.
    (isIP(host) !== 0 && !isPublicAddress(host))
  ) {
    throw new SafeFetchError('URL_NOT_ALLOWED');
  }
  return url;
}

/**
 * Resolves with c-ares, not `dns.lookup`: a silent nameserver then cannot hold
 * the thread pool that the marketplaces and mail also resolve on.
 */
async function resolvePublic(hostname: string) {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  const [v4, v6] = await Promise.all([
    resolver.resolve4(hostname).catch(() => []),
    resolver.resolve6(hostname).catch(() => []),
  ]);
  return [
    ...v4.map((address) => ({ address, family: 4 })),
    ...v6.map((address) => ({ address, family: 6 })),
  ];
}

export const publicLookup: LookupFunction = (hostname, options, callback) => {
  void resolvePublic(hostname).then((list) => {
    // One answer for "no such name" and "private name": the caller must not
    // learn which internal names exist.
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
      return callback(new SafeFetchError('URL_UNREACHABLE'), '', 4);
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

export function fetchPublicText(
  raw: string,
  maxBytes: number,
): Promise<string> {
  const url = parsePublicHttpsUrl(raw);
  return new Promise((resolve, reject) => {
    // The deadline rejects by itself: some replies end a request without any
    // response or error event.
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    signal.addEventListener('abort', () =>
      reject(new SafeFetchError('URL_UNREACHABLE')),
    );
    const req = request(
      url,
      {
        lookup: publicLookup,
        // A pooled socket would skip the lookup.
        agent: false,
        headers: {
          Accept: 'text/csv, text/plain',
          'Accept-Encoding': 'identity',
          'User-Agent': 'PazarVision-Import',
        },
        signal,
      },
      (res) => {
        const fail = (code: SafeFetchError['code']) => {
          res.destroy();
          req.destroy();
          reject(new SafeFetchError(code));
        };
        // Redirects are not followed.
        if (res.statusCode !== 200) return fail('URL_UNREACHABLE');
        const type = res.headers['content-type'] ?? '';
        const encoding = res.headers['content-encoding'] ?? 'identity';
        if (/html|json|xml/i.test(type) || encoding !== 'identity') {
          return fail('URL_NOT_CSV');
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return fail('URL_TOO_LARGE');
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(
              Buffer.concat(chunks),
            );
            // The database cannot store a NUL character.
            if (text.includes('\0')) throw new Error('NUL');
            resolve(text);
          } catch {
            reject(new SafeFetchError('URL_NOT_CSV'));
          }
        });
        res.on('error', () => reject(new SafeFetchError('URL_UNREACHABLE')));
      },
    );
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      reject(new SafeFetchError('URL_UNREACHABLE'));
    });
    req.on('error', (error) =>
      reject(
        error instanceof SafeFetchError
          ? error
          : new SafeFetchError('URL_UNREACHABLE'),
      ),
    );
    req.end();
  });
}
