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
    // Printed so a backend started with the old settings cannot go unnoticed.
    console.log(`Etkin anahtar: ${process.env.CHANNEL_KEK_ACTIVE ?? '(yok)'}`);
    const r = await rewrapAllTenants(app);
    console.log(
      `Mağaza: ${r.tenants}, yenilenen: ${r.rewrapped}, başarısız: ${r.failed}, eski anahtarda kalan: ${r.remaining}`,
    );
    if (r.failed || r.remaining) {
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
