import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

describe('RPT-03 Excel/PDF export & authorized scheduled email reports (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`rpt3-a-${run}`, `rpt3-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let userIdA: string;
  let userIdB: string;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createTestApp();
    const regA = await registerOwner(app, {
      tenantName: slugs[0],
      tenantSlug: slugs[0],
      name: 'Owner A',
      email: `${slugs[0]}@test.local`,
      password,
    });
    tokenA = regA.body.data.accessToken as string;
    userIdA = (
      await http().get('/api/v1/auth/me').set(auth()).expect(200)
    ).body.data.id as string;

    const regB = await registerOwner(app, {
      tenantName: slugs[1],
      tenantSlug: slugs[1],
      name: 'Owner B',
      email: `${slugs[1]}@test.local`,
      password,
    });
    tokenB = regB.body.data.accessToken as string;
    userIdB = (
      await http().get('/api/v1/auth/me').set(auth(tokenB)).expect(200)
    ).body.data.id as string;
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('exports sales report as valid XLSX and PDF buffers', async () => {
    await http()
      .get('/api/v1/reports/sales/export?from=2026-12-01&to=2026-12-10&format=xlsx')
      .expect(401);

    const xlsxRes = await http()
      .get('/api/v1/reports/sales/export?from=2026-12-01&to=2026-12-10&format=xlsx')
      .set(auth())
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const xlsxBuf = xlsxRes.body as Buffer;
    expect(xlsxRes.headers['content-type']).toContain(
      'spreadsheetml.sheet',
    );
    expect(xlsxBuf[0]).toBe(0x50);
    expect(xlsxBuf[1]).toBe(0x4b);

    const pdfRes = await http()
      .get('/api/v1/reports/sales/export?from=2026-12-01&to=2026-12-10&format=pdf')
      .set(auth())
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const pdfBuf = pdfRes.body as Buffer;
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfBuf.toString('utf8').startsWith('%PDF-1.4')).toBe(true);
  });

  it('allows scheduling email report only for authorized tenant members and delivers via MailService', async () => {
    // Cross-tenant / unauthorized user MUST be rejected with 403
    await http()
      .post('/api/v1/reports/schedules')
      .set(auth())
      .send({
        reportType: 'sales',
        format: 'pdf',
        cadence: 'weekly',
        recipientUserId: userIdB,
      })
      .expect(403);

    // Authorized member of same tenant succeeds
    const created = (
      await http()
        .post('/api/v1/reports/schedules')
        .set(auth())
        .send({
          reportType: 'sales',
          format: 'xlsx',
          cadence: 'daily',
          recipientUserId: userIdA,
        })
        .expect(201)
    ).body.data;

    expect(created.isActive).toBe(true);
    expect(created.recipientEmail).toBe(`${slugs[0]}@test.local`);

    // Send now triggers delivery and updates lastSentAt
    const sent = (
      await http()
        .post(`/api/v1/reports/schedules/${created.id}/send-now`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(sent.lastSentAt).toBeTruthy();

    // Tenant B cannot deactivate Tenant A's schedule
    await http()
      .post(`/api/v1/reports/schedules/${created.id}/deactivate`)
      .set(auth(tokenB))
      .expect(404);

    // Deactivate succeeds
    const deactivated = (
      await http()
        .post(`/api/v1/reports/schedules/${created.id}/deactivate`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(deactivated.isActive).toBe(false);
  });
});
