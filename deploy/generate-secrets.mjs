#!/usr/bin/env node
// INF-13: writes a fresh production secrets file. Never prints secret values.
//   node deploy/generate-secrets.mjs <output-file>
// The output must be OUTSIDE the repository; it is created with mode 600 and never overwritten.
// Copy it to the server as /etc/pazarvision/secrets.env (root:root 600). Keep an offline copy of
// CHANNEL_KEKS and TOTP_ENCRYPTION_KEY: losing the first makes every stored marketplace credential
// unreadable, losing the second locks every 2FA user out (recovery codes included).
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = process.argv[2];
if (!out) {
  console.error('kullanım: node deploy/generate-secrets.mjs <çıktı-dosyası>');
  process.exit(2);
}
const repo = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
let parent;
try {
  parent = realpathSync(dirname(resolve(out))); // resolves symlinks/junctions
} catch {
  console.error('çıktı klasörü yok');
  process.exit(2);
}
const target = join(parent, basename(out));
const rel = relative(repo, target);
const insideRepo = rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
if (insideRepo) {
  console.error('çıktı repo dışında olmalı (secret repoya girmez)');
  process.exit(2);
}
if (existsSync(target)) {
  console.error('dosya zaten var; mevcut secret üzerine yazılmaz');
  process.exit(2);
}

// Same rule as backend/src/config/env.validation.ts weakSecretReason (keep in sync): a random value
// that happens to look like a template word is drawn again.
const PLACEHOLDER =
  /change[-_ ]?me|changeit|placeholder|example|secret|password|parola|sifre|şifre|<[^>]*>|^x+$|^test|^dev|^local/i;
// URL-safe: no characters that need escaping inside connection URLs.
function token(bytes) {
  for (;;) {
    const value = randomBytes(bytes).toString('base64url');
    if (!PLACEHOLDER.test(value) && new Set(value).size >= 10) return value;
  }
}
// Unique per run (rotation on the same day must not repeat an id); matches credential-cipher KEK_ID.
const kekId = `k${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(4).toString('hex')}`;
const s = {
  POSTGRES_PASSWORD: token(32),
  TM_APP_DB_PASSWORD: token(32),
  TM_MIGRATOR_DB_PASSWORD: token(32),
  REDIS_PASSWORD: token(32),
  STORAGE_ACCESS_KEY: token(15),
  STORAGE_SECRET_KEY: token(32),
  JWT_ACCESS_SECRET: token(48),
  LISTING_IMAGE_SECRET: token(48),
  SESSION_SECRET: token(48),
  // 2FA secrets at rest. Changing it makes every enrolled authenticator unreadable.
  TOTP_ENCRYPTION_KEY: token(48),
  CHANNEL_KEKS: `${kekId}:${randomBytes(32).toString('base64')}`,
  CHANNEL_KEK_ACTIVE: kekId,
};
const lines = [
  // Production checks (env.validation.ts, security/mail/storage config) run only with this value.
  `# Üretildi: ${new Date().toISOString()} — deploy/generate-secrets.mjs. Repoya koymayın.`,
  'NODE_ENV=production',
  ...Object.entries(s).map(([k, v]) => `${k}=${v}`),
  `DATABASE_URL=postgresql://tm_app:${s.TM_APP_DB_PASSWORD}@postgres:5432/ticaret_merkezi`,
  `MIGRATION_DATABASE_URL=postgresql://tm_migrator:${s.TM_MIGRATOR_DB_PASSWORD}@postgres:5432/ticaret_merkezi`,
  `REDIS_URL=redis://:${s.REDIS_PASSWORD}@redis:6379`,
  '',
];
writeFileSync(target, lines.join('\n'), { mode: 0o600, flag: 'wx' });
console.log(`yazıldı: ${target} (${Object.keys(s).length + 4} değişken)`);
if (process.platform === 'win32') {
  console.warn('UYARI: Windows mod 600 uygulamaz; dosyanın erişim izinlerini elle kısıtlayın.');
} else {
  console.log('izin: 600');
}
