import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { vi } from 'vitest';
import {
  MAIL_TRANSPORT,
  type OutgoingMail,
} from '../src/mail/mail.transport.js';
import { MonitoringService } from '../src/monitoring/monitoring.service.js';
import { QueueService } from '../src/queue/queue.service.js';
import { createTestApp } from './helpers.js';

const TOKEN = randomBytes(24).toString('hex');

describe('OPS-02 metrics and alerts (e2e)', () => {
  let app: NestExpressApplication;
  const sent: OutgoingMail[] = [];
  const mail = { send: async (m: OutgoingMail) => void sent.push(m) };
  const saved: Record<string, string | undefined> = {};
  const env = {
    METRICS_TOKEN: TOKEN,
    ALERT_EMAIL: 'ops@test.local',
    // Other test files leave jobs in the shared queues.
    ALERT_QUEUE_FAILED: '1000000',
    ALERT_QUEUE_WAITING: '1000000',
    ALERT_INTERVAL_MS: '3600000',
  };

  beforeAll(async () => {
    for (const [key, value] of Object.entries(env)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createTestApp(
      {},
      { providers: [{ provide: MAIL_TRANSPORT, useValue: mail }] },
    );
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const metrics = (token?: string) => {
    const r = request(app.getHttpServer()).get('/api/v1/metrics');
    return token ? r.set({ Authorization: `Bearer ${token}` }) : r;
  };

  it('serves metrics only with the token', async () => {
    await metrics().expect(401);
    await metrics('wrong').expect(401);
    const res = await metrics(TOKEN).expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('tm_database_up 1');
    expect(res.text).toMatch(
      /tm_queue_jobs\{queue="[a-z0-9.-]+",state="failed"\} \d+/,
    );
  });

  it('mails once when Redis goes down and once when it is back', async () => {
    const monitoring = app.get(MonitoringService);
    const redisMails = () =>
      sent.filter((m) => m.text.toLowerCase().includes('redis'));
    const down = vi
      .spyOn(app.get(QueueService), 'health')
      .mockResolvedValue('down');
    await monitoring.check();
    await monitoring.check();
    expect(redisMails()).toHaveLength(1);
    expect(redisMails()[0].to).toBe('ops@test.local');
    down.mockRestore();
    await monitoring.check();
    expect(redisMails()).toHaveLength(2);
    expect(redisMails()[1].subject).toContain('düzeldi');
    expect(redisMails()[1].text).toContain('ulaşılamıyor');
  });
});
