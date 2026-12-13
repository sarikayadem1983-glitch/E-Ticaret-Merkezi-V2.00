/** OPS-02: what is measured, when it is an alert, and the Prometheus text. */

export type Up = 'up' | 'down';

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface Snapshot {
  database: Up;
  redis: Up;
  uptimeSeconds: number;
  queues: Record<string, QueueCounts>;
  /** Marketplace sync jobs finished in the last hour. */
  sync: { total: number; failed: number };
}

export interface Limits {
  queueFailed: number;
  queueWaiting: number;
}

export interface Alert {
  key: string;
  message: string;
}

/** Fewer jobs than this say nothing about a failure rate. */
const SYNC_MIN_JOBS = 5;

export function evaluate(s: Snapshot, limits: Limits): Alert[] {
  const alerts: Alert[] = [];
  const add = (key: string, message: string) => alerts.push({ key, message });
  if (s.database === 'down') add('database_down', 'Veritabanına ulaşılamıyor');
  if (s.redis === 'down')
    add('redis_down', 'Kuyruk Redis sunucusuna ulaşılamıyor');
  for (const [name, q] of Object.entries(s.queues)) {
    if (q.failed > limits.queueFailed) {
      add(
        `queue_failed:${name}`,
        `${name} kuyruğunda ${q.failed} başarısız iş var`,
      );
    }
    if (q.waiting > limits.queueWaiting) {
      add(
        `queue_backlog:${name}`,
        `${name} kuyruğunda ${q.waiting} iş bekliyor`,
      );
    }
  }
  const { total, failed } = s.sync;
  if (total >= SYNC_MIN_JOBS && failed * 2 >= total) {
    add(
      'sync_failure_rate',
      `Son 1 saatte ${total} senkrondan ${failed} tanesi başarısız`,
    );
  }
  return alerts;
}

export function transitions(active: ReadonlySet<string>, now: Alert[]) {
  const keys = new Set(now.map((a) => a.key));
  return {
    raised: now.filter((a) => !active.has(a.key)),
    resolved: [...active].filter((key) => !keys.has(key)),
  };
}

export function renderMetrics(s: Snapshot): string {
  const lines = [
    `tm_database_up ${s.database === 'up' ? 1 : 0}`,
    `tm_redis_up ${s.redis === 'up' ? 1 : 0}`,
    `tm_process_uptime_seconds ${Math.round(s.uptimeSeconds)}`,
    `tm_sync_jobs_last_hour{result="total"} ${s.sync.total}`,
    `tm_sync_jobs_last_hour{result="failed"} ${s.sync.failed}`,
  ];
  for (const [name, counts] of Object.entries(s.queues)) {
    for (const [state, n] of Object.entries(counts)) {
      lines.push(`tm_queue_jobs{queue="${name}",state="${state}"} ${n}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
