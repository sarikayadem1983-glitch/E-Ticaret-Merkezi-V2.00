import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { detectFormat, MAX_IMAGE_BYTES } from '../catalog/image-processing.js';

/** Official Trendyol image CDNs (`cdn.dsmcdn.com`; docs also show `img-trendyol.mncdn.com`); more suffixes via TRENDYOL_IMAGE_HOSTS. */
export const DEFAULT_IMAGE_HOSTS: readonly string[] = ['dsmcdn.com', 'mncdn.com'];
const TIMEOUT_MS = 10_000;
const MAX_CONCURRENT = 3;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export class ImageDownloadError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** Host suffix list: default + comma separated env value (bare domains, no scheme). */
export function allowedHosts(extra: string | undefined): string[] {
  const more = (extra ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^\./, ''))
    .filter(
      (h) => /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h) && h.includes('.'),
    );
  return [...DEFAULT_IMAGE_HOSTS, ...more];
}

/** `host` equals an allowed domain or is a subdomain of one. */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase();
  return allowed.some((a) => h === a || h.endsWith(`.${a}`));
}

/** Loopback, private, link-local, CGNAT, multicast, reserved and mapped forms. */
export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const a = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isPrivateAddress(mapped[1]!);
    if (a.startsWith('::ffff:')) return true;
    return (
      a === '::' ||
      a === '::1' ||
      /^f[cd]/.test(a) ||
      /^fe[89ab]/.test(a) ||
      a.startsWith('ff') ||
      a.startsWith('64:ff9b') ||
      a.startsWith('2001:db8')
    );
  }
  return true;
}

export interface Resolved {
  address: string;
  family: 4 | 6;
}
export interface Fetched {
  status: number;
  contentType: string;
  body: Buffer;
}
export interface DownloaderDeps {
  resolve(host: string): Promise<Resolved[]>;
  /** One GET to the already validated address; never follows redirects. */
  fetch(url: URL, to: Resolved, maxBytes: number): Promise<Fetched>;
}

const defaultResolve = (host: string): Promise<Resolved[]> =>
  new Promise((resolve, reject) =>
    dnsLookup(host, { all: true }, (err, addrs) =>
      err
        ? reject(err)
        : resolve(
            addrs.map((a) => ({
              address: a.address,
              family: a.family as 4 | 6,
            })),
          ),
    ),
  );

/** TCP connects to the validated IP (no second DNS lookup, so no rebinding); TLS/Host stay the URL's host. */
const defaultFetch = (
  url: URL,
  to: Resolved,
  maxBytes: number,
): Promise<Fetched> =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        protocol: 'https:',
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { accept: 'image/jpeg,image/png,image/webp' },
        lookup: (_host, options, cb) => {
          // Node may ask for all addresses (happy eyeballs); answer with the pinned one.
          if ((options as { all?: boolean }).all) {
            (cb as (e: null, a: Resolved[]) => void)(null, [to]);
          } else {
            (cb as (e: null, a: string, f: number) => void)(
              null,
              to.address,
              to.family,
            );
          }
        },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          reject(new ImageDownloadError('TOO_LARGE'));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new ImageDownloadError('TOO_LARGE'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers['content-type'] ?? '')
              .split(';')[0]!
              .trim()
              .toLowerCase(),
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', () => reject(new ImageDownloadError('NETWORK')));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new ImageDownloadError('TIMEOUT'));
    });
    req.on('error', () => reject(new ImageDownloadError('NETWORK')));
    req.end();
  });

/**
 * Downloads one Trendyol product image (INT-TY import). SSRF guards: https only,
 * host allow-list, no redirects, every resolved address must be public (the
 * connection is pinned to it), 8 MB cap, image content type + magic bytes,
 * timeout, at most 3 downloads at once. Built by a factory in TrendyolModule.
 */
export class TrendyolImageDownloader {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly deps: DownloaderDeps;
  private readonly hosts: string[];

  constructor(deps?: Partial<DownloaderDeps>, hostsEnv?: string) {
    this.deps = { resolve: defaultResolve, fetch: defaultFetch, ...deps };
    this.hosts = allowedHosts(hostsEnv ?? process.env.TRENDYOL_IMAGE_HOSTS);
  }

  async download(rawUrl: string): Promise<Buffer> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new ImageDownloadError('BAD_URL');
    }
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      (url.port !== '' && url.port !== '443') ||
      isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0 ||
      !hostAllowed(url.hostname, this.hosts)
    ) {
      throw new ImageDownloadError('HOST_NOT_ALLOWED');
    }
    await this.acquire();
    try {
      let addrs: Resolved[];
      try {
        addrs = await this.deps.resolve(url.hostname);
      } catch {
        throw new ImageDownloadError('DNS');
      }
      if (
        addrs.length === 0 ||
        addrs.some((a) => isPrivateAddress(a.address))
      ) {
        throw new ImageDownloadError('PRIVATE_ADDRESS');
      }
      const res = await this.deps.fetch(url, addrs[0]!, MAX_IMAGE_BYTES);
      if (res.status !== 200) throw new ImageDownloadError('HTTP_STATUS');
      if (!TYPES.has(res.contentType)) {
        throw new ImageDownloadError('BAD_CONTENT_TYPE');
      }
      if (res.body.length > MAX_IMAGE_BYTES) {
        throw new ImageDownloadError('TOO_LARGE');
      }
      if (!detectFormat(res.body)) throw new ImageDownloadError('BAD_CONTENT');
      return res.body;
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((r) => this.waiting.push(r));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
  }
}
