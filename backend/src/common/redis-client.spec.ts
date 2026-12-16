import { afterEach, describe, expect, it } from 'vitest';
import { redisClient, sentinelList } from './redis-client.js';

describe('redisClient (INF-14)', () => {
  const saved = process.env.REDIS_SENTINELS;
  afterEach(() => {
    if (saved === undefined) delete process.env.REDIS_SENTINELS;
    else process.env.REDIS_SENTINELS = saved;
  });

  it('reads the Sentinel list and rejects malformed entries', () => {
    expect(sentinelList(undefined)).toBeNull();
    expect(sentinelList('  ')).toBeNull();
    expect(sentinelList('a:26379, b:26380')).toEqual([
      { host: 'a', port: 26379 },
      { host: 'b', port: 26380 },
    ]);
    for (const bad of ['a', 'a:0', 'a:x', ':26379']) {
      expect(() => sentinelList(bad)).toThrow('REDIS_SENTINELS');
    }
  });

  it('uses the URL without Sentinel, and takes password and db from it with Sentinel', () => {
    const url = 'redis://:p%40ss@redis-host:6390/2';
    delete process.env.REDIS_SENTINELS;
    const direct = redisClient(url, { lazyConnect: true });
    expect(direct.options).toMatchObject({ host: 'redis-host', port: 6390 });
    direct.disconnect();

    process.env.REDIS_SENTINELS = 's1:26379';
    const viaSentinel = redisClient(url, { lazyConnect: true });
    expect(viaSentinel.options).toMatchObject({
      name: 'tm',
      password: 'p@ss',
      sentinelPassword: 'p@ss',
      db: 2,
      sentinels: [{ host: 's1', port: 26379 }],
    });
    viaSentinel.disconnect();
  });
});
