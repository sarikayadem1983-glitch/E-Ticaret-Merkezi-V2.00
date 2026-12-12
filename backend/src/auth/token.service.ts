import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

export interface AccessTokenPayload {
  sub: string;
  tid: string;
  perms: string[];
  /**
   * The membership's auth_version when the token was issued. Tokens issued before
   * memberships existed carry no `ver` and are read as 0; auth_version starts at 1,
   * so they count as stale once the guard compares versions.
   */
  ver: number;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface MfaChallengePayload {
  sub: string;
  tid: string;
  ver: number;
  jti: string;
  purpose: '2fa_challenge';
}

export interface MfaChallengeResult {
  mfaRequired: true;
  challengeToken: string;
  methods: ['totp', 'recovery_code'];
}

@Injectable()
export class TokenService {
  private readonly refreshTtlMs: number;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    const days = Number(config.get('REFRESH_TOKEN_TTL_DAYS') ?? 7);
    this.refreshTtlMs = days * 24 * 60 * 60 * 1000;
  }

  async signAccess(
    payload: AccessTokenPayload,
  ): Promise<{ token: string; expiresIn: number }> {
    const token = await this.jwt.signAsync(payload);
    const { exp, iat } = this.jwt.decode<{ exp: number; iat: number }>(token);
    return { token, expiresIn: exp - iat };
  }

  async verifyAccess(token: string): Promise<AccessTokenPayload> {
    const payload = await this.jwt.verifyAsync<
      Omit<AccessTokenPayload, 'ver'> & { ver?: unknown; purpose?: unknown }
    >(token);
    // USR-20: single-purpose tokens (e.g. 2fa_challenge) must never be accepted as access tokens.
    if (payload.purpose !== undefined) {
      throw new Error('Geçersiz erişim belirteci');
    }
    const { ver } = payload;
    if (ver !== undefined && !Number.isInteger(ver)) {
      throw new Error('Geçersiz token sürümü');
    }
    return { ...payload, ver: (ver as number | undefined) ?? 0 };
  }

  /** USR-20: short-lived (5m), single-purpose challenge token with unique jti. */
  async signMfaChallenge(
    payload: Omit<MfaChallengePayload, 'purpose' | 'jti'>,
  ): Promise<string> {
    return this.jwt.signAsync(
      { ...payload, jti: randomUUID(), purpose: '2fa_challenge' as const },
      { expiresIn: '5m' },
    );
  }

  async verifyMfaChallenge(token: string): Promise<MfaChallengePayload> {
    const payload = await this.jwt.verifyAsync<Partial<MfaChallengePayload>>(token);
    if (
      payload.purpose !== '2fa_challenge' ||
      typeof payload.sub !== 'string' ||
      typeof payload.tid !== 'string' ||
      typeof payload.jti !== 'string' ||
      payload.jti.length < 16 ||
      !Number.isInteger(payload.ver)
    ) {
      throw new Error('Geçersiz 2FA doğrulama belirteci');
    }
    return {
      sub: payload.sub,
      tid: payload.tid,
      ver: payload.ver as number,
      jti: payload.jti,
      purpose: '2fa_challenge',
    };
  }

  /** Opaque refresh token; only its SHA-256 hash is stored. */
  newRefreshToken(): { token: string; hash: string; expiresAt: Date } {
    const token = randomBytes(48).toString('base64url');
    return {
      token,
      hash: TokenService.hash(token),
      expiresAt: new Date(Date.now() + this.refreshTtlMs),
    };
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
