import { timingSafeEqual } from 'node:crypto';
import {
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '../auth/decorators.js';
import { renderMetrics } from './alert-rules.js';
import { MonitoringService } from './monitoring.service.js';

/** Prometheus scrape endpoint. Off (404) without METRICS_TOKEN. */
@Public()
@Controller('metrics')
export class MonitoringController {
  private readonly token: Buffer | undefined;

  constructor(
    config: ConfigService,
    private readonly monitoring: MonitoringService,
  ) {
    const token = config.get<string>('METRICS_TOKEN');
    // A short token is a guessable one: treat it as not configured.
    this.token = token && token.length >= 32 ? Buffer.from(token) : undefined;
  }

  @Get()
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(@Headers('authorization') authorization?: string) {
    if (!this.token) throw new NotFoundException();
    const given = Buffer.from(authorization?.replace(/^Bearer /, '') ?? '');
    if (
      given.length !== this.token.length ||
      !timingSafeEqual(given, this.token)
    ) {
      throw new UnauthorizedException();
    }
    return renderMetrics(await this.monitoring.snapshot());
  }
}
