export interface InvitationsConfig {
  ttlMs: number;
  /** Origin of the web app; links are `${appOrigin}/invite/<token>`. */
  appOrigin: string;
  /**
   * FKC-06: origin of the FaturaKes host (FATURAKES_ORIGIN), or null. Mail links for a
   * flow started on FaturaKes point here; the address is never taken from the request.
   */
  faturakesOrigin: string | null;
}

/** Product a flow was started from: set by the BFF from its verified host scope. */
export type LinkProduct = 'pazarvision' | 'faturakes';

/** Header the BFF sets (X-TM-Product). Anything but the exact value means PazarVision. */
export function parseLinkProduct(
  header: string | string[] | undefined,
): LinkProduct {
  return header === 'faturakes' ? 'faturakes' : 'pazarvision';
}

/** A FaturaKes flow but no FATURAKES_ORIGIN: the mail is not sent (never a PazarVision link). */
export class LinkOriginMissingError extends Error {
  override name = 'LinkOriginMissingError';
}

/**
 * Picks the mail link origin from the fixed server-side list. FaturaKes flows need
 * FATURAKES_ORIGIN; without it they fail closed instead of linking to APP_ORIGIN.
 */
export function linkOrigin(
  config: InvitationsConfig,
  product: LinkProduct,
): string {
  if (product === 'pazarvision') return config.appOrigin;
  if (!config.faturakesOrigin) {
    throw new LinkOriginMissingError('FATURAKES_ORIGIN tanımlı değil');
  }
  return config.faturakesOrigin;
}

function parseOrigin(
  name: string,
  origin: string,
  production: boolean,
): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error(`${name} geçerli bir origin olmalı`);
  }
  if (url.origin !== origin) {
    throw new Error(`${name} yalnızca origin içermeli (yol olmadan)`);
  }
  if (production && url.protocol !== 'https:') {
    throw new Error(`Production'da ${name} https olmalı`);
  }
  return url.origin;
}

export const INVITATIONS_CONFIG = Symbol('INVITATIONS_CONFIG');

const MAX_TTL_HOURS = 30 * 24;

export function loadInvitationsConfig(
  env: Record<string, string | undefined>,
): InvitationsConfig {
  const raw = env.INVITATION_TTL_HOURS;
  const hours = raw === undefined || raw === '' ? 7 * 24 : Number(raw);
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_TTL_HOURS) {
    throw new Error(
      `INVITATION_TTL_HOURS 1–${MAX_TTL_HOURS} arasında bir tam sayı olmalı`,
    );
  }
  const production = env.NODE_ENV === 'production';
  const appOrigin = parseOrigin(
    'APP_ORIGIN',
    env.APP_ORIGIN ?? env.FRONTEND_URL ?? 'http://localhost:3000',
    production,
  );
  const faturakesOrigin = env.FATURAKES_ORIGIN
    ? parseOrigin('FATURAKES_ORIGIN', env.FATURAKES_ORIGIN, production)
    : null;
  return { ttlMs: hours * 60 * 60 * 1000, appOrigin, faturakesOrigin };
}
