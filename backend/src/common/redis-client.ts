import { Redis, type RedisOptions } from 'ioredis';

/**
 * INF-14: one place that decides how to reach Redis. With `REDIS_SENTINELS`
 * ("host:26379,host:26379,...") the client asks Sentinel for the current
 * master and follows a failover; without it, `url` is used as before. The
 * password and database number still come from `url`.
 */
export function redisClient(url: string, options: RedisOptions): Redis {
  const sentinels = sentinelList(process.env.REDIS_SENTINELS);
  if (!sentinels) return new Redis(url, options);
  const parsed = new URL(url);
  const password = decodeURIComponent(parsed.password) || undefined;
  return new Redis({
    ...options,
    sentinels,
    name: process.env.REDIS_SENTINEL_MASTER || 'tm',
    password,
    sentinelPassword: password,
    db: Number(parsed.pathname.slice(1)) || 0,
    // A demoted master answers READONLY: reconnect and ask Sentinel again.
    reconnectOnError: (error) =>
      error.message.startsWith('READONLY') ? 2 : false,
  });
}

export function sentinelList(
  value: string | undefined,
): { host: string; port: number }[] | null {
  if (!value?.trim()) return null;
  return value.split(',').map((entry) => {
    const [host, port] = entry.trim().split(':');
    const n = Number(port);
    if (!host || !Number.isInteger(n) || n < 1 || n > 65535) {
      throw new Error('REDIS_SENTINELS "host:port,host:port" biçiminde olmalı');
    }
    return { host, port: n };
  });
}
