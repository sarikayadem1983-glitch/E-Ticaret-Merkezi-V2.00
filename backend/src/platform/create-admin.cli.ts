/**
 * OPS-04 operator command: the only way to create, disable or re-enrol a
 * platform admin.
 * Usage (from backend/, after build):
 *   node --env-file=../.env dist/platform/create-admin.cli.js create <email>
 *   node --env-file=../.env dist/platform/create-admin.cli.js disable <email>
 *   node --env-file=../.env dist/platform/create-admin.cli.js reset-totp <email>
 * `create` reads the password from stdin (never from the arguments, which other
 * processes can see) and prints the authenticator setup link once.
 */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { buildOtpAuthUrl } from '../auth/totp.engine.js';
import { PlatformAdminService } from './platform-admin.service.js';

const ISSUER = 'PazarVision Platform';

async function readPassword(): Promise<string> {
  const tty = process.stdin.isTTY === true;
  process.stderr.write('Parola (en az 16 karakter): ');
  // On a terminal the typed characters must not be shown: readline writes its
  // echo to `output`, which swallows everything.
  const lines = createInterface({
    input: process.stdin,
    output: new Writable({ write: (_chunk, _encoding, done) => done() }),
    terminal: tty,
  });
  for await (const line of lines) {
    lines.close();
    if (tty) process.stderr.write('\n');
    return line;
  }
  return '';
}

async function main(): Promise<number> {
  const [command, email] = process.argv.slice(2);
  if (!['create', 'disable', 'reset-totp'].includes(command ?? '') || !email) {
    console.error(
      'Kullanım: create-admin.cli.js create|disable|reset-totp <e-posta>',
    );
    return 2;
  }
  process.env.QUEUE_WORKERS = 'false';
  let app:
    | Awaited<ReturnType<typeof NestFactory.createApplicationContext>>
    | undefined;
  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error'],
    });
    const admins = app.get(PlatformAdminService);
    if (command === 'disable') {
      await admins.disable(email);
      console.log('Yönetici kapatıldı; açık oturumları sona erdi.');
      return 0;
    }
    const { secret } =
      command === 'create'
        ? await admins.create(email, await readPassword())
        : await admins.resetTotp(email);
    console.log('Doğrulama uygulamasına ekleyin (yalnız bir kez gösterilir):');
    console.log(buildOtpAuthUrl(email, secret, ISSUER));
    return 0;
  } catch (e) {
    // Only our own short messages; database errors may carry query text.
    const own =
      e instanceof Error && /^(Geçersiz|Parola|Yönetici|TOTP)/.test(e.message);
    console.error(own ? (e as Error).message : 'Hata: işlem yapılamadı');
    return 1;
  } finally {
    await app?.close();
  }
}

process.exitCode = await main();
