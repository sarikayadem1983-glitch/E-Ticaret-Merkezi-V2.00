import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;
export const RECOVERY_CODE_COUNT = 10;

/** RFC 4648 Base32 encode (without padding, standard for authenticator apps). */
export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/** RFC 4648 Base32 decode (case-insensitive, ignores spaces/hyphens/padding). */
export function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (!clean) throw new Error('TOTP sırrı boş olamaz');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error(`Geçersiz Base32 karakteri: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Generates a 160-bit (20-byte) cryptographically random Base32 TOTP secret. */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

export function currentTotpStep(
  nowMs = Date.now(),
  periodSeconds = TOTP_PERIOD_SECONDS,
): bigint {
  return BigInt(Math.floor(nowMs / 1000 / periodSeconds));
}

/** RFC 4226 HOTP / RFC 6238 TOTP (HMAC-SHA1, 6 digits). */
export function generateTotpCode(
  secretBase32: string,
  step: bigint,
  digits = TOTP_DIGITS,
): string {
  const key = decodeBase32(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(step);
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

/**
 * Verifies a 6-digit TOTP code within ±window steps using constant-time comparison.
 * Replay protection: rejects any step <= lastUsedStep.
 * Returns the matched step on success, or null on failure.
 */
export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options: {
    nowMs?: number;
    window?: number;
    lastUsedStep?: bigint | null;
  } = {},
): bigint | null {
  const code = rawCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return null;

  const nowStep = currentTotpStep(options.nowMs ?? Date.now());
  const window = options.window ?? TOTP_WINDOW;
  const lastUsed = options.lastUsedStep ?? null;
  const candidateBuf = Buffer.from(code, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const step = nowStep + BigInt(delta);
    if (step < 0n) continue;
    if (lastUsed !== null && step <= lastUsed) continue;
    const expected = generateTotpCode(secretBase32, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      candidateBuf.length === expectedBuf.length &&
      timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return step;
    }
  }
  return null;
}

/** Builds a standard otpauth:// URI for authenticator apps (Google Authenticator, Authy, 1Password). */
export function buildOtpAuthUrl(
  email: string,
  secretBase32: string,
  issuer = 'PazarVision',
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function deriveAesKey(keyMaterial: string): Buffer {
  if (!keyMaterial || keyMaterial.length < 16) {
    throw new Error('TOTP şifreleme anahtarı en az 16 karakter olmalıdır');
  }
  return createHash('sha256')
    .update(`pazarvision:usr20:totp:v1:${keyMaterial}`)
    .digest();
}

/** AES-256-GCM authenticated encryption for storing TOTP secrets at rest. */
export function encryptTotpSecret(
  secretBase32: string,
  keyMaterial: string,
): string {
  const key = deriveAesKey(keyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(secretBase32, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptTotpSecret(
  encrypted: string,
  keyMaterial: string,
): string {
  const parts = encrypted.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Geçersiz şifreli TOTP formatı');
  }
  const key = deriveAesKey(keyMaterial);
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const ciphertext = Buffer.from(parts[3], 'hex');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Geçersiz şifreli TOTP formatı');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}

/** Generates single-use human-readable recovery codes (e.g. ABCD-EFGH). */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const raw = randomBytes(8);
    let str = '';
    for (let i = 0; i < 8; i++) {
      str += RECOVERY_ALPHABET[raw[i] % RECOVERY_ALPHABET.length];
    }
    codes.add(`${str.slice(0, 4)}-${str.slice(4, 8)}`);
  }
  return [...codes];
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Keyed HMAC-SHA256 hex digest (64 chars) for recovery codes. */
export function hashRecoveryCode(rawCode: string, keyMaterial: string): string {
  const normalized = normalizeRecoveryCode(rawCode);
  return createHmac('sha256', `pazarvision:usr20:recovery:v1:${keyMaterial}`)
    .update(normalized)
    .digest('hex');
}
