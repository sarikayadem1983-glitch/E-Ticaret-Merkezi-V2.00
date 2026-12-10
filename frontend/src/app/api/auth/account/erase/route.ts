import { backendFetch } from '@/server/backend-client';
import {
  checkCsrf,
  clientContext,
  errorResponse,
  readJsonBody,
  relay,
  unauthenticated,
} from '@/server/http';
import {
  clearSessionCookie,
  currentSession,
  sessionStore,
  withSessionErrors,
} from '@/server/session';

/**
 * OPS-05: erases the signed-in user's own account (KVKK). Only the password
 * is forwarded; the backend re-checks it and refuses store owners. On success
 * the server-side session is deleted and the cookie cleared, like logout.
 */
export async function POST(req: Request) {
  return withSessionErrors(async () => {
    const csrf = checkCsrf(req);
    if (csrf) return csrf;
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const password = (parsed.body as { password?: unknown } | null)?.password;
    if (typeof password !== 'string') {
      return errorResponse(422, 'VALIDATION_ERROR', 'Şifrenizi girin');
    }

    const client = clientContext(req);
    const current = await currentSession(client);
    if (!current) {
      await clearSessionCookie();
      return unauthenticated();
    }
    const result = await current.manager.send(
      current.sid,
      current.session,
      (accessToken) =>
        backendFetch('auth/me/erase', {
          method: 'POST',
          body: { password },
          accessToken,
          client,
        }),
    );
    if (result.kind === 'signed-out') {
      await clearSessionCookie();
      return unauthenticated();
    }
    if (!result.response.ok) return relay(result.response);

    await (await sessionStore()).destroy(current.sid);
    await clearSessionCookie();
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  });
}
