import { backendFetch } from '@/server/backend-client';
import { clientContext } from '@/server/http';

/** Backend token: base64url payload and signature. Nothing else is forwarded. */
const TOKEN = /^[A-Za-z0-9_-]{1,150}\.[A-Za-z0-9_-]{43}$/;

/**
 * INT-TY-01b-2: the public address a marketplace downloads a product image from.
 * No session: the backend checks the signature and rate-limits by client IP. The
 * backend itself stays unpublished; this is the only thing forwarded to it.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!TOKEN.test(token)) return new Response(null, { status: 404 });
  let res: Response;
  try {
    res = await backendFetch(`public/listing-images/${token}`, { client: clientContext(req) });
  } catch {
    return new Response(null, { status: 502 });
  }
  if (!res.ok) {
    return new Response(null, { status: res.status === 429 ? 429 : 404 });
  }
  return new Response(res.body, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
