import { EventEmitter } from 'node:events';
import {
  fetchPublicText,
  isPublicAddress,
  parsePublicHttpsUrl,
  publicLookup,
} from './safe-fetch.js';

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: mocks.lookup }));
vi.mock('node:https', () => ({ request: mocks.request }));

describe('IMP-03 address rules', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001::1',
    'not-an-ip',
  ])('rejects %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['8.8.8.8', '172.32.0.1', '2a00:1450:4001::200e'])(
    'allows %s',
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );

  it.each([
    'http://example.com/a.csv',
    'ftp://example.com/a.csv',
    'https://user:pass@example.com/a.csv',
    'https://example.com:8443/a.csv',
    'https://127.0.0.1/a.csv',
    'https://[::1]/a.csv',
    'https://2130706433/a.csv',
    'https://0x7f.0.0.1/a.csv',
    'nonsense',
  ])('refuses the address %s', (url) => {
    expect(() => parsePublicHttpsUrl(url)).toThrow('URL_NOT_ALLOWED');
  });

  it('refuses a name when any of its addresses is private', async () => {
    mocks.lookup.mockImplementation((_h, _o, cb) =>
      cb(null, [
        { address: '8.8.8.8', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ]),
    );
    const error = await new Promise((resolve) =>
      publicLookup('rebind.test', { all: true }, (e) => resolve(e)),
    );
    expect(error).toMatchObject({ code: 'URL_UNREACHABLE' });
  });
});

describe('IMP-03 download', () => {
  const answer = (
    status: number,
    headers: Record<string, string>,
    body: Buffer[],
  ) =>
    mocks.request.mockImplementation((_url, _options, onResponse) => {
      const req = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: () => {
          const res = Object.assign(new EventEmitter(), {
            statusCode: status,
            headers,
            destroy: vi.fn(),
          });
          onResponse(res);
          for (const chunk of body) res.emit('data', chunk);
          res.emit('end');
        },
      });
      return req;
    });
  const url = 'https://example.com/a.csv';

  it('refuses a protocol switch instead of waiting forever', async () => {
    mocks.request.mockImplementation(() => {
      const req: EventEmitter = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: () => {
          req.emit('upgrade', {}, { destroy: vi.fn() });
        },
      });
      return req;
    });
    await expect(fetchPublicText(url, 100)).rejects.toMatchObject({
      code: 'URL_UNREACHABLE',
    });
  });

  it('runs only two name lookups at a time', async () => {
    const pending: (() => void)[] = [];
    mocks.lookup.mockImplementation((_h, _o, cb) =>
      pending.push(() => cb(null, [{ address: '8.8.8.8', family: 4 }])),
    );
    const results = [1, 2, 3].map(
      (n) =>
        new Promise((resolve) =>
          publicLookup(`h${n}.test`, { all: true }, (e) => resolve(e)),
        ),
    );
    await expect(results[2]).resolves.toMatchObject({
      code: 'URL_UNREACHABLE',
    });
    expect(pending).toHaveLength(2);
    pending.forEach((answer) => answer());
    await expect(results[0]).resolves.toBeNull();
  });

  it('returns the text and pins the checked lookup without pooling', async () => {
    answer(200, { 'content-type': 'text/csv' }, [Buffer.from('a;b\n')]);
    await expect(fetchPublicText(url, 100)).resolves.toBe('a;b\n');
    expect(mocks.request.mock.calls[0][1]).toMatchObject({
      lookup: publicLookup,
      agent: false,
    });
  });

  it.each([
    [302, { location: 'https://10.0.0.1/' }, [], 'URL_UNREACHABLE'],
    [200, { 'content-type': 'text/html' }, [], 'URL_NOT_CSV'],
    [200, { 'content-encoding': 'gzip' }, [], 'URL_NOT_CSV'],
    [200, {}, [Buffer.alloc(101)], 'URL_TOO_LARGE'],
    [200, {}, [Buffer.from([0xff, 0xfe, 0x00])], 'URL_NOT_CSV'],
    [200, {}, [Buffer.from('a;\0b')], 'URL_NOT_CSV'],
  ] as const)('refuses status %s %o', async (status, headers, body, code) => {
    answer(status, headers, [...body]);
    await expect(fetchPublicText(url, 100)).rejects.toMatchObject({ code });
  });
});
