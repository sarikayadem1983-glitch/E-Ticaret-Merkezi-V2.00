import { describe, expect, it } from 'vitest';
import {
  evaluate,
  renderMetrics,
  type Snapshot,
  transitions,
} from './alert-rules.js';

const healthy: Snapshot = {
  database: 'up',
  redis: 'up',
  uptimeSeconds: 12,
  queues: { 'sync.run': { waiting: 1, active: 0, delayed: 0, failed: 0 } },
  sync: { total: 10, failed: 1 },
};
const limits = { queueFailed: 10, queueWaiting: 100 };
const keys = (s: Partial<Snapshot>) =>
  evaluate({ ...healthy, ...s }, limits).map((a) => a.key);

describe('alert rules', () => {
  it('is quiet when everything is healthy', () => {
    expect(keys({})).toEqual([]);
  });

  it('reports a database or queue Redis outage', () => {
    expect(keys({ database: 'down', redis: 'down' })).toEqual([
      'database_down',
      'redis_down',
    ]);
  });

  it('reports dead letters and backlog per queue above the limit', () => {
    expect(
      keys({
        queues: { a: { waiting: 101, active: 0, delayed: 0, failed: 11 } },
      }),
    ).toEqual(['queue_failed:a', 'queue_backlog:a']);
  });

  it('reports a sync failure rate only with enough jobs', () => {
    expect(keys({ sync: { total: 4, failed: 4 } })).toEqual([]);
    expect(keys({ sync: { total: 6, failed: 3 } })).toEqual([
      'sync_failure_rate',
    ]);
  });

  it('separates new and resolved alerts', () => {
    const { raised, resolved } = transitions(new Set(['a', 'b']), [
      { key: 'b', message: 'B' },
      { key: 'c', message: 'C' },
    ]);
    expect(raised.map((a) => a.key)).toEqual(['c']);
    expect(resolved).toEqual(['a']);
  });

  it('renders Prometheus text', () => {
    const text = renderMetrics(healthy);
    expect(text).toContain('tm_database_up 1');
    expect(text).toContain('tm_queue_jobs{queue="sync.run",state="waiting"} 1');
    expect(text).toContain('tm_sync_jobs_last_hour{result="failed"} 1');
  });
});
