/**
 * R-30 operator command: moves every record under the active channel KEK
 * (docs/SECURITY.md, "Anahtar rotasyonu"). Usage (from backend/, after build):
 *   QUEUE_WORKERS=false node dist/channels/rewrap-keys.cli.js
 * Exit 0: nothing is left under an older key. Safe to run again. No secrets printed.
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { rewrapAllTenants } from './rewrap-keys.js';

async function main(): Promise<number> {
  process.env.QUEUE_WORKERS = 'false';
  let app:
    | Awaited<ReturnType<typeof NestFactory.createApplicationContext>>
    | undefined;
  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error', 'warn'],
    });
    const first = await rewrapAllTenants(app);
    // A second pass catches rows that changed while the first one ran.
    const check = await rewrapAllTenants(app);
    console.log(
      `Mağaza: ${first.tenants}, yenilenen: ${first.rewrapped + check.rewrapped}, başarısız: ${check.failed}`,
    );
    if (check.failed || check.rewrapped) {
      console.error('Eski anahtarı KALDIRMAYIN; komutu yeniden çalıştırın.');
      return 1;
    }
    console.log('Eski anahtarla şifreli kayıt kalmadı.');
    return 0;
  } catch {
    // Errors may carry query text or configuration; only the outcome is shown.
    console.error('Hata: anahtar yenileme çalıştırılamadı');
    return 1;
  } finally {
    await app?.close();
  }
}

process.exitCode = await main();
