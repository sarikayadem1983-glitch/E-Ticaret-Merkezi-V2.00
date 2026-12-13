import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthService } from '../health/health.service.js';
import { MailDeliveryError } from '../mail/mail.errors.js';
import { MailService } from '../mail/mail.service.js';
import { QueueService } from '../queue/queue.service.js';
import { SyncStatsService } from '../sync/sync-stats.service.js';
import {
  type Alert,
  evaluate,
  type Limits,
  type Snapshot,
  transitions,
} from './alert-rules.js';

const HOUR_MS = 3_600_000;

/**
 * OPS-02. Checks itself on a timer and mails ALERT_EMAIL when a problem starts
 * or ends. The mail goes straight out, not through the queue: the queue may be
 * what is broken. State is per process; an app that is down cannot report
 * itself, so an outside uptime check on /health is still needed.
 */
@Injectable()
export class MonitoringService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Monitoring');
  private readonly recipient: string | undefined;
  private readonly limits: Limits;
  private readonly intervalMs: number;
  /** Open alerts: key to the message that was mailed. */
  private readonly active = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    config: ConfigService,
    private readonly health: HealthService,
    private readonly queue: QueueService,
    private readonly sync: SyncStatsService,
    private readonly mail: MailService,
  ) {
    const number = (name: string, fallback: number) => {
      const value = Number(config.get<string>(name) ?? fallback);
      return Number.isFinite(value) && value >= 0 ? value : fallback;
    };
    this.recipient = config.get<string>('ALERT_EMAIL') || undefined;
    this.limits = {
      queueFailed: number('ALERT_QUEUE_FAILED', 10),
      queueWaiting: number('ALERT_QUEUE_WAITING', 100),
    };
    this.intervalMs = Math.max(10_000, number('ALERT_INTERVAL_MS', 60_000));
  }

  onModuleInit(): void {
    if (!this.recipient) return;
    this.timer = setInterval(() => void this.check(), this.intervalMs);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async snapshot(): Promise<Snapshot> {
    const [database, redis] = await Promise.all([
      this.health.isDatabaseUp(),
      this.queue.health(),
    ]);
    const since = new Date(Date.now() - HOUR_MS);
    const [queues, sync] = await Promise.all([
      redis === 'up' ? this.queue.counts().catch(() => ({})) : {},
      database
        ? this.sync.outcomesSince(since).catch(() => ({ total: 0, failed: 0 }))
        : { total: 0, failed: 0 },
    ]);
    return {
      database: database ? 'up' : 'down',
      redis,
      uptimeSeconds: process.uptime(),
      queues,
      sync,
    };
  }

  /** One round of the alert timer. Never throws. */
  async check(): Promise<void> {
    if (!this.recipient || this.running) return;
    this.running = true;
    try {
      const now = evaluate(await this.snapshot(), this.limits);
      const { raised, resolved } = transitions(
        new Set(this.active.keys()),
        now,
      );
      if (raised.length > 0) {
        await this.notify('Alarm', raised);
        for (const a of raised) this.active.set(a.key, a.message);
      }
      if (resolved.length > 0) {
        await this.notify(
          'Alarm düzeldi',
          resolved.map((key) => ({ key, message: this.active.get(key)! })),
        );
        for (const key of resolved) this.active.delete(key);
      }
    } catch (error) {
      // Not marked as sent: the next round tries again.
      // Only the name and the short delivery code: messages may carry details.
      const code = error instanceof MailDeliveryError ? ` (${error.code})` : '';
      this.logger.error(
        `Alarm denetimi başarısız: ${(error as Error).name}${code}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async notify(title: string, alerts: Alert[]): Promise<void> {
    const lines = alerts.map((a) => `- ${a.message}`);
    this.logger.warn(`${title}: ${alerts.map((a) => a.key).join(', ')}`);
    await this.mail.send({
      to: this.recipient!,
      subject: `[E-Ticaret Merkezi] ${title} (${alerts.length})`,
      text: lines.join('\n'),
      html: `<pre>${lines.join('\n')}</pre>`,
    });
  }
}
