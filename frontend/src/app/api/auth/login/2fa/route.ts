import { backendFetch } from '@/server/backend-client';
import {
  checkCsrf,
  clientContext,
  errorResponse,
  readJsonBody,
  relay,
} from '@/server/http';
import type { TokenPair } from '@/server/session-manager';
import { readyRedis } from '@/server/redis';
import { startSession, withSessionErrors } from '@/server/session';

const isString = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;

/** USR-20: completes the 2FA login challenge and establishes a server-side BFF session. */
export async function POST(req: Request) {
  return withSessionErrors(async () => {
    const csrf = checkCsrf(req);
    if (csrf) return csrf;
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const { challengeToken, code } = (parsed.body ?? {}) as Record<
      string,
      unknown
    >;
    const trimmedCode = typeof code === 'string' ? code.trim() : '';
    if (!isString(challengeToken, 20, 2048) || !isString(trimmedCode, 6, 32)) {
      return errorResponse(
        422,
        'VALIDATION_ERROR',
        'Doğrulama oturumu ve 6 haneli kod veya kurtarma kodu gerekli',
      );
    }

    await readyRedis();
    const client = clientContext(req);
    const res = await backendFetch('auth/login/2fa', {
      method: 'POST',
      body: { challengeToken, code: trimmedCode },
      client,
    });
    if (!res.ok) return relay(res);

    const { data } = (await res.json()) as { data: TokenPair };
    const failed = await startSession(data, client);
    return (
      failed ??
      Response.json(
        { data: { ok: true } },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    );
  });
}
