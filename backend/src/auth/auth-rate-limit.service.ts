import { Inject, Injectable } from '@nestjs/common';
import { accountKey, ipBucket } from '../rate-limit/client-key.js';
import {
  AUTH_RATE_LIMITS,
  type AuthRateLimits,
} from '../rate-limit/rate-limit.config.js';
import { RateLimitedException } from '../rate-limit/rate-limit.errors.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';

/**
 * Auth endpoint limits. Keys depend only on the submitted email and the client
 * IP, never on whether the account exists, so a 429 reveals nothing about users.
 * The IP is `req.ip`, which honours X-Forwarded-For only from TRUST_PROXY peers.
 */
@Injectable()
export class AuthRateLimitService {
  constructor(
    private readonly limiter: RateLimiterService,
    @Inject(AUTH_RATE_LIMITS) private readonly limits: AuthRateLimits,
  ) {}

  /**
   * Call before checking the password. The attempt is counted up front, so
   * parallel requests cannot all pass; a successful login clears it again.
   */
  /** INF-15: number of recent failed login attempts for this (account, ip) pair. */
  async loginFailureCount(ip: string | undefined, email: string): Promise<number> {
    const client = ipBucket(ip);
    const account = accountKey(email);
    return this.limiter.attemptCount(`login:acct-ip:${account}:${client}`);
  }

  async beforeLogin(ip: string | undefined, email: string): Promise<void> {
    const client = ipBucket(ip);
    const account = accountKey(email);
    await this.limiter.hit(`login:ip:${client}`, this.limits.loginPerIp);

    const entries = [
      {
        key: `login:acct-ip:${account}:${client}`,
        policy: this.limits.loginPerAccountIp,
      },
    ];
    // An IP the owner recently logged in from is exempt from the account-wide
    // backoff, so attackers elsewhere cannot lock the owner out.
    if (!(await this.limiter.isMarked(trustedKey(account, client)))) {
      entries.push({
        key: `login:acct:${account}`,
        policy: this.limits.loginPerAccount,
      });
    }
    await this.limiter.attempt(entries);
  }

  async loginSucceeded(ip: string | undefined, email: string): Promise<void> {
    const client = ipBucket(ip);
    const account = accountKey(email);
    await this.limiter.reset(
      `login:acct-ip:${account}:${client}`,
      `login:acct:${account}`,
    );
    await this.limiter.mark(
      trustedKey(account, client),
      this.limits.trustedIpTtlMs,
    );
  }

  async beforeRegister(ip: string | undefined): Promise<void> {
    await this.limiter.hit(
      `register:ip:${ipBucket(ip)}`,
      this.limits.registerPerIp,
    );
  }

  /**
   * INF-20: false once the address reached its limit. The caller then answers
   * exactly as usual but does nothing, so the limit reveals no account.
   */
  async registerAccountAllowed(email: string): Promise<boolean> {
    try {
      await this.limiter.hit(
        `register:acct:${accountKey(email)}`,
        this.limits.registerPerAccount,
      );
      return true;
    } catch (error) {
      if (error instanceof RateLimitedException) return false;
      throw error;
    }
  }

  /**
   * OPS-05: account erasure re-checks the password, so it is limited like a
   * login, per user (the caller is already authenticated).
   */
  async beforeErasure(userId: string): Promise<void> {
    await this.limiter.hit(`erase:user:${userId}`, this.limits.erasePerUser);
  }

  async beforeRefresh(ip: string | undefined): Promise<void> {
    await this.limiter.hit(
      `refresh:ip:${ipBucket(ip)}`,
      this.limits.refreshPerIp,
    );
  }

  /** USR-20: limits 2FA code verification attempts per IP and per challenge token. */
  async beforeTwoFactorVerify(
    ip: string | undefined,
    challengeJti?: string,
  ): Promise<void> {
    await this.limiter.hit(
      `2fa:ip:${ipBucket(ip)}`,
      this.limits.tokenUsePerIp,
    );
    if (challengeJti) {
      await this.limiter.hit(`2fa:challenge:${challengeJti}`, {
        limit: 5,
        windowMs: 5 * 60_000,
      });
    }
  }

  /** USR-20: single-use tracking for 2FA login challenges (5m TTL matches JWT exp). */
  async isTwoFactorChallengeUsed(jti: string): Promise<boolean> {
    return this.limiter.isMarked(`2fa:used:${jti}`);
  }

  async markTwoFactorChallengeUsed(jti: string): Promise<void> {
    await this.limiter.mark(`2fa:used:${jti}`, 5 * 60_000);
  }

  /** USR-20: per-user rate limit on authenticated 2FA management endpoints. */
  /** Own bucket: typos here must not use up the confirm attempts. */
  async beforeTwoFactorSetup(userId: string): Promise<void> {
    await this.limiter.hit(`2fa:setup:${userId}`, this.limits.erasePerUser);
  }

  async beforeTwoFactorAction(userId: string): Promise<void> {
    await this.limiter.hit(`2fa:user:${userId}`, this.limits.erasePerUser);
  }
}

function trustedKey(account: string, client: string): string {
  return `login:trusted:${account}:${client}`;
}
