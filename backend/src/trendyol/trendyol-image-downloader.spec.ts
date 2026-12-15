import { describe, expect, it, vi } from 'vitest';
import {
  allowedHosts,
  hostAllowed,
  isPrivateAddress,
  TrendyolImageDownloader,
  type Fetched,
  type Resolved,
} from './trendyol-image-downloader.js';

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(40),
]);
const URL_OK = 'https://cdn.dsmcdn.com/ty1/product/media/images/a.jpg';

function make(opts: {
  addrs?: Resolved[];
  res?: Partial<Fetched>;
  hosts?: string;
}) {
  const resolve = vi.fn(() =>
    Promise.resolve(
      opts.addrs ?? [{ address: '151.101.1.1', family: 4 as const }],
    ),
  );
  const fetch = vi.fn(() =>
    Promise.resolve({
      status: 200,
      contentType: 'image/jpeg',
      body: JPEG,
      ...opts.res,
    }),
  );
  return {
    dl: new TrendyolImageDownloader({ resolve, fetch }, opts.hosts ?? ''),
    resolve,
    fetch,
  };
}

describe('allow list helpers', () => {
  it('matches domain and subdomains only', () => {
    const a = allowedHosts(undefined);
    expect(hostAllowed('cdn.dsmcdn.com', a)).toBe(true);
    expect(hostAllowed('dsmcdn.com', a)).toBe(true);
    expect(hostAllowed('img-trendyol.mncdn.com', a)).toBe(true);
    expect(hostAllowed('evilmncdn.com', a)).toBe(false);
    expect(hostAllowed('evildsmcdn.com', a)).toBe(false);
    expect(hostAllowed('dsmcdn.com.evil.io', a)).toBe(false);
  });
  it('extends from env, ignoring junk', () => {
    const a = allowedHosts('img.example.com, ,http://x,nodot');
    expect(a).toEqual(['dsmcdn.com', 'mncdn.com', 'img.example.com']);
  });
  it('flags private, loopback and mapped addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('151.101.1.1')).toBe(false);
    expect(isPrivateAddress('2606:4700::1')).toBe(false);
  });
});

describe('TrendyolImageDownloader', () => {
  it('downloads an allowed https image', async () => {
    const { dl, fetch } = make({});
    await expect(dl.download(URL_OK)).resolves.toEqual(JPEG);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['http scheme', 'http://cdn.dsmcdn.com/a.jpg'],
    ['foreign host', 'https://evil.example.com/a.jpg'],
    ['suffix trick', 'https://cdn.dsmcdn.com.evil.io/a.jpg'],
    ['credentials', 'https://u:p@cdn.dsmcdn.com/a.jpg'],
    ['odd port', 'https://cdn.dsmcdn.com:8443/a.jpg'],
    ['ip literal', 'https://127.0.0.1/a.jpg'],
    ['garbage', 'not a url'],
  ])('rejects %s without any network call', async (_n, url) => {
    const { dl, resolve, fetch } = make({});
    await expect(dl.download(url)).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an allowed host resolving to a private address', async () => {
    const { dl, fetch } = make({
      addrs: [
        { address: '151.101.1.1', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
    });
    await expect(dl.download(URL_OK)).rejects.toThrow('PRIVATE_ADDRESS');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects redirects and other non-200 answers', async () => {
    const { dl } = make({ res: { status: 302 } });
    await expect(dl.download(URL_OK)).rejects.toThrow('HTTP_STATUS');
  });

  it('rejects wrong content type, wrong magic bytes and oversize bodies', async () => {
    await expect(
      make({ res: { contentType: 'text/html' } }).dl.download(URL_OK),
    ).rejects.toThrow('BAD_CONTENT_TYPE');
    await expect(
      make({ res: { body: Buffer.from('<svg xmlns=...></svg>') } }).dl.download(
        URL_OK,
      ),
    ).rejects.toThrow('BAD_CONTENT');
    await expect(
      make({
        res: { body: Buffer.alloc(8 * 1024 * 1024 + 1, 0xff) },
      }).dl.download(URL_OK),
    ).rejects.toThrow('TOO_LARGE');
  });

  it('accepts hosts added by env', async () => {
    const { dl } = make({ hosts: 'img.example.com' });
    await expect(
      dl.download('https://img.example.com/a.jpg'),
    ).resolves.toBeInstanceOf(Buffer);
  });

  it('runs at most 3 downloads at once', async () => {
    let active = 0;
    let peak = 0;
    const dl = new TrendyolImageDownloader(
      {
        resolve: () => Promise.resolve([{ address: '151.101.1.1', family: 4 }]),
        fetch: async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
          return { status: 200, contentType: 'image/jpeg', body: JPEG };
        },
      },
      '',
    );
    await Promise.all(Array.from({ length: 8 }, () => dl.download(URL_OK)));
    expect(peak).toBe(3);
  });
});
