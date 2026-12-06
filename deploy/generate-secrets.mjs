#!/usr/bin/env node
// INF-13: writes a fresh production secrets file. Never prints secret values.
//   node deploy/generate-secrets.mjs <output-file>
// The output must be OUTSIDE the repository; it is created with mode 600 and never overwritten.
// Copy it to the server as /etc/pazarvision/secrets.env (root:root 600). Keep an offline copy of
// CHANNEL_KEKS: losing it makes every stored marketplace credential unreadable.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = process.argv[2];
if (!out) {
  console.error('kullanım: node deploy/generate-secrets.mjs <çıktı-dosyası>');
  process.exit(2);
}
const target = resolve(out);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!relative(repo, target).startsWith('..')) {
  console.error('çıktı repo dışında olmalı (secret repoya girmez)');
  process.exit(2);
}
if (existsSync(target)) {
  console.error('dosya zaten var; mevcut secret üzerine yazılmaz');
  process.exit(2);
}

// URL-safe: no characters that need escaping inside connection URLs.
const token = (bytes) => randomBytes(bytes).toString('base64url');
const kekId = `k${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`;
const s = {
  POSTGRES_PASSWORD: token(32),
  TM_APP_DB_PASSWORD: token(32),
  TM_MIGRATOR_DB_PASSWORD: token(32),
  REDIS_PASSWORD: token(32),
  STORAGE_ACCESS_KEY: token(15),
  STORAGE_SECRET_KEY: token(32),
  JWT_ACCESS_SECRET: token(48),
  SESSION_SECRET: token(48),
  CHANNEL_KEKS: `${kekId}:${randomBytes(32).toString('base64')}`,
  CHANNEL_KEK_ACTIVE: kekId,
};
const lines = [
  `# Üretildi: ${new Date().toISOString()} — deploy/generate-secrets.mjs. Repoya koymayın.`,
  ...Object.entries(s).map(([k, v]) => `${k}=${v}`),
  `DATABASE_URL=postgresql://tm_app:${s.TM_APP_DB_PASSWORD}@postgres:5432/ticaret_merkezi`,
  `MIGRATION_DATABASE_URL=postgresql://tm_migrator:${s.TM_MIGRATOR_DB_PASSWORD}@postgres:5432/ticaret_merkezi`,
  `REDIS_URL=redis://:${s.REDIS_PASSWORD}@redis:6379`,
  '',
];
writeFileSync(target, lines.join('\n'), { mode: 0o600, flag: 'wx' });
console.log(`yazıldı: ${target} (${Object.keys(s).length + 3} değişken, mod 600)`);
