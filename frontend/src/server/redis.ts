import 'server-only';
import { Redis } from 'ioredis';
import { serverEnv } from './env';

const globalForRedis = globalThis as unknown as { tmRedis?: Redis };

const OPTIONS = {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  commandTimeout: 1000,
  connectTimeout: 2000,
};

/** INF-14: with REDIS_SENTINELS set, follow the master Sentinel reports (as the backend does). */
function connect(url: string): Redis {
  const list = process.env.REDIS_SENTINELS?.trim();
  if (!list) return new Redis(url, OPTIONS);
  const parsed = new URL(url);
  const password = decodeURIComponent(parsed.password) || undefined;
  return new Redis({
    ...OPTIONS,
    sentinels: list.split(',').map((entry) => {
      const [host, port] = entry.trim().split(':');
      return { host, port: Number(port) };
    }),
    name: process.env.REDIS_SENTINEL_MASTER || 'tm',
    password,
    sentinelPassword: password,
    db: Number(parsed.pathname.slice(1)) || 0,
    reconnectOnError: (error: Error) => (error.message.startsWith('READONLY') ? 2 : false),
  });
}

/**
 * One client per process (kept on globalThis so dev hot reload does not leak
 * connections). Commands fail fast while Redis is down instead of queueing.
 */
export function redis(): Redis {
  if (!globalForRedis.tmRedis) {
    const client = connect(serverEnv().redisUrl);
    let down = false;
    client.on('error', (error: Error) => {
      if (!down) console.error(`[bff] Redis bağlantı hatası: ${error.message}`);
      down = true;
    });
    client.on('ready', () => {
      down = false;
    });
    globalForRedis.tmRedis = client;
  }
  return globalForRedis.tmRedis;
}

/**
 * The client, once connected. Waits briefly for the first connection (or a
 * reconnect) instead of failing the request; throws if Redis stays down.
 */
export async function readyRedis(timeoutMs = 2000): Promise<Redis> {
  const client = redis();
  if (client.status === 'ready') return client;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off('ready', onReady);
      reject(new Error('Redis bağlantısı hazır değil'));
    }, timeoutMs);
    function onReady() {
      clearTimeout(timer);
      resolve();
    }
    client.once('ready', onReady);
  });
  return client;
}
