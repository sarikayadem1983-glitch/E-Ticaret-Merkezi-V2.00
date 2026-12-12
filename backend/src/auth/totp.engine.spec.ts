import { describe, expect, it } from 'vitest';
import {
  buildOtpAuthUrl,
  currentTotpStep,
  decodeBase32,
  decryptTotpSecret,
  encodeBase32,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from './totp.engine.js';

const TEST_KEY = 'unit-test-totp-key-material-32-chars!!';

describe('USR-20 totp.engine', () => {
  it('encodes and decodes RFC 4648 Base32 round-trip', () => {
    const raw = Buffer.from('12345678901234567890', 'ascii');
    const b32 = encodeBase32(raw);
    expect(b32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(decodeBase32(b32).equals(raw)).toBe(true);
  });

  it('matches RFC 6238 SHA-1 test vector at T=59s (step 1)', () => {
    // RFC 6238 Appendix B: secret "12345678901234567890" at time 59 -> 94287082 -> last 6 digits 287082
    const secret = encodeBase32(Buffer.from('12345678901234567890', 'ascii'));
    expect(generateTotpCode(secret, 1n)).toBe('287082');
    expect(generateTotpCode(secret, currentTotpStep(59_000))).toBe('287082');
  });

  it('verifies TOTP within ±1 window and blocks replay of same/older steps', () => {
    const secret = generateTotpSecret();
    const nowMs = 1_700_000_000_000;
    const step = currentTotpStep(nowMs);
    const code = generateTotpCode(secret, step);

    expect(verifyTotpCode(secret, code, { nowMs })).toBe(step);
    // Replay of same step must be rejected
    expect(verifyTotpCode(secret, code, { nowMs, lastUsedStep: step })).toBeNull();
    // Next step succeeds
    const nextCode = generateTotpCode(secret, step + 1n);
    expect(
      verifyTotpCode(secret, nextCode, { nowMs, lastUsedStep: step }),
    ).toBe(step + 1n);
    // Non-6-digit garbage rejected
    expect(verifyTotpCode(secret, '12345', { nowMs })).toBeNull();
    expect(verifyTotpCode(secret, 'abcdef', { nowMs })).toBeNull();
  });

  it('encrypts and decrypts TOTP secrets with AES-256-GCM and rejects tampering', () => {
    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, TEST_KEY);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptTotpSecret(encrypted, TEST_KEY)).toBe(secret);

    // Wrong key fails
    expect(() =>
      decryptTotpSecret(encrypted, 'different-key-material-32-chars!!!'),
    ).toThrow();
    // Tampered ciphertext fails auth tag check
    const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decryptTotpSecret(tampered, TEST_KEY)).toThrow();
  });

  it('builds valid otpauth URI and generates unique normalized recovery codes', () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUrl('owner@example.com', secret);
    expect(uri).toContain('otpauth://totp/PazarVision:owner%40example.com?');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=PazarVision');

    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }

    // Normalization makes hyphen/case insensitive matching deterministic
    const h1 = hashRecoveryCode(codes[0], TEST_KEY);
    const h2 = hashRecoveryCode(codes[0].toLowerCase().replace('-', ' '), TEST_KEY);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
  });
});
