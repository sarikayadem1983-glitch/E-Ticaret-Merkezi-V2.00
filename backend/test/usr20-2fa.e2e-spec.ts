import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { currentTotpStep, generateTotpCode } from '../src/auth/totp.engine.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

describe('USR-20 Two-Factor Authentication (TOTP & recovery codes) (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`u20-a-${run}`, `u20-b-${run}`];
  let emailA: string;
  let tokenA: string;
  let tokenB: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    app = await createTestApp();

    emailA = `${slugs[0]}@test.local`;
    const regA = await registerOwner(app, {
      tenantName: `U20 A ${run}`,
      tenantSlug: slugs[0],
      name: 'Sahip A',
      email: emailA,
      password: PASSWORD,
    });
    tokenA = regA.body.data.accessToken as string;

    const regB = await registerOwner(app, {
      tenantName: `U20 B ${run}`,
      tenantSlug: slugs[1],
      name: 'Sahip B',
      email: `${slugs[1]}@test.local`,
      password: PASSWORD,
    });
    tokenB = regB.body.data.accessToken as string;
  });

  afterAll(async () => {
    if (app) await app.close();
    await purgeTenants(slugs);
  });

  it('enrolls TOTP, enforces 2FA login challenge + replay protection, supports single-use recovery codes, and enforces admin 2FA policy', async () => {
    // 1. Initial status: disabled
    const st0 = await http()
      .get('/api/v1/auth/2fa/status')
      .set(bearer(tokenA))
      .expect(200);
    expect(st0.body.data.enabled).toBe(false);
    expect(st0.body.data.remainingRecoveryCodes).toBe(0);

    // 2. Policy cannot be enabled before caller has 2FA active (self-lockout guard)
    await http()
      .patch('/api/v1/auth/2fa/policy')
      .set(bearer(tokenB))
      .send({ require2faForAdmins: true })
      .expect(422);

    // 3. Setup generates Base32 secret & otpauth URL without enabling 2FA yet
    const setupRes = await http()
      .post('/api/v1/auth/2fa/setup')
      .send({ password: PASSWORD })
      .set(bearer(tokenA))
      .expect(200);
    const secret = setupRes.body.data.secret as string;
    expect(secret.length).toBeGreaterThanOrEqual(24);
    expect(setupRes.body.data.otpauthUrl).toContain('otpauth://totp/PazarVision:');

    // 4. Confirm rejects invalid code, succeeds with valid TOTP and returns 10 recovery codes
    await http()
      .post('/api/v1/auth/2fa/confirm')
      .set(bearer(tokenA))
      .send({ code: '000000' })
      .expect(401);

    const stepNow = currentTotpStep();
    const confirmCode = generateTotpCode(secret, stepNow);
    const confirmRes = await http()
      .post('/api/v1/auth/2fa/confirm')
      .set(bearer(tokenA))
      .send({ code: confirmCode })
      .expect(200);
    expect(confirmRes.body.data.enabled).toBe(true);
    const recoveryCodes = confirmRes.body.data.recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(10);

    // 5. Login now returns a single-purpose 2FA challenge instead of access tokens
    const loginStep1 = await http()
      .post('/api/v1/auth/login')
      .send({ email: emailA, password: PASSWORD })
      .expect(200);
    expect(loginStep1.body.data.mfaRequired).toBe(true);
    expect(loginStep1.body.data.accessToken).toBeUndefined();
    const challengeToken = loginStep1.body.data.challengeToken as string;

    // 6. Security check: challenge token MUST NOT be accepted as a Bearer access token
    await http()
      .get('/api/v1/auth/me')
      .set(bearer(challengeToken))
      .expect(401);

    // 7. Replay protection: reusing the same TOTP code from confirm step is refused
    await http()
      .post('/api/v1/auth/login/2fa')
      .send({ challengeToken, code: confirmCode })
      .expect(401);

    // 8. Single-use recovery code completes login and cannot be reused
    const loginStep2 = await http()
      .post('/api/v1/auth/login/2fa')
      .send({ challengeToken, code: recoveryCodes[0] })
      .expect(200);
    expect(typeof loginStep2.body.data.accessToken).toBe('string');
    const newAccessToken = loginStep2.body.data.accessToken as string;

    await http()
      .get('/api/v1/auth/me')
      .set(bearer(newAccessToken))
      .expect(200);

    // Reusing the same challengeToken with another valid recovery code MUST fail (single-use challenge)
    await http()
      .post('/api/v1/auth/login/2fa')
      .send({ challengeToken, code: recoveryCodes[1] })
      .expect(401);

    // Regenerating recovery codes with a recovery code fails WITHOUT burning that recovery code
    await http()
      .post('/api/v1/auth/2fa/recovery-codes/regenerate')
      .set(bearer(newAccessToken))
      .send({ password: PASSWORD, code: recoveryCodes[1] })
      .expect(401);

    const st1 = await http()
      .get('/api/v1/auth/2fa/status')
      .set(bearer(newAccessToken))
      .expect(200);
    expect(st1.body.data.enabled).toBe(true);
    expect(st1.body.data.remainingRecoveryCodes).toBe(9);

    // 9. Owner enables admin 2FA policy -> disabling 2FA is now blocked (403)
    await http()
      .patch('/api/v1/auth/2fa/policy')
      .set(bearer(newAccessToken))
      .send({ require2faForAdmins: true })
      .expect(200);

    await http()
      .post('/api/v1/auth/2fa/disable')
      .set(bearer(newAccessToken))
      .send({ password: PASSWORD, code: recoveryCodes[1] })
      .expect(403);

    // 10. Turn policy off -> wrong password fails (401), valid password + recovery code disables 2FA
    await http()
      .patch('/api/v1/auth/2fa/policy')
      .set(bearer(newAccessToken))
      .send({ require2faForAdmins: false })
      .expect(200);

    await http()
      .post('/api/v1/auth/2fa/disable')
      .set(bearer(newAccessToken))
      .send({ password: 'Wrong-Password-1', code: recoveryCodes[1] })
      .expect(401);

    await http()
      .post('/api/v1/auth/2fa/disable')
      .set(bearer(newAccessToken))
      .send({ password: PASSWORD, code: recoveryCodes[1] })
      .expect(200);

    // 11. Normal login works directly again after 2FA is disabled
    const normalLogin = await http()
      .post('/api/v1/auth/login')
      .send({ email: emailA, password: PASSWORD })
      .expect(200);
    expect(normalLogin.body.data.mfaRequired).toBeUndefined();
    expect(typeof normalLogin.body.data.accessToken).toBe('string');
  });
});
