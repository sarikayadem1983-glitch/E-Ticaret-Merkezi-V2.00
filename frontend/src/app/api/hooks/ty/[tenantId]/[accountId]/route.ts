import { backendFetch } from '@/server/backend-client';
import { clientContext } from '@/server/http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * INT-04: the address a marketplace calls for order events. No session: the
 * backend checks `x-api-key` and rate-limits by client IP. The request body is
 * never read or forwarded.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; accountId: string }> },
) {
  const { tenantId, accountId } = await ctx.params;
  if (!UUID.test(tenantId) || !UUID.test(accountId)) {
    return new Response(null, { status: 404 });
  }
  const apiKey = req.headers.get('x-api-key') ?? '';
  let res: Response;
  try {
    res = await backendFetch(`public/webhooks/ty/${tenantId}/${accountId}`, {
      method: 'POST',
      apiKey: KEY.test(apiKey) ? apiKey : undefined,
      client: clientContext(req),
    });
  } catch {
    return new Response(null, { status: 502 });
  }
  return new Response(null, { status: res.status });
}
