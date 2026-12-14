/**
 * OPS-03 operator command, run by deploy/host/pv-backup-alert when the nightly
 * backup fails: node dist/monitoring/backup-alert.cli.js
 * Loads only the mail module, so it works while the database is down.
 * Exit 0: the mail server accepted the message.
 */
import { NestFactory } from '@nestjs/core';
import { MailDeliveryError } from '../mail/mail.errors.js';
import { MailModule } from '../mail/mail.module.js';
import { MailService } from '../mail/mail.service.js';
import { sendBackupAlert } from './backup-alert.js';

async function main(): Promise<number> {
  let app:
    | Awaited<ReturnType<typeof NestFactory.createApplicationContext>>
    | undefined;
  try {
    app = await NestFactory.createApplicationContext(MailModule, {
      logger: ['error'],
      abortOnError: false,
    });
    const sent = await sendBackupAlert(
      app.get(MailService),
      process.env.ALERT_EMAIL,
    );
    if (!sent) console.error('ALERT_EMAIL boş: yedek uyarısı gönderilemedi');
    else console.log('Yedek uyarısı gönderildi.');
    return sent ? 0 : 1;
  } catch (error) {
    // Only the short delivery code: other messages may carry configuration.
    const code = error instanceof MailDeliveryError ? ` (${error.code})` : '';
    console.error(`Hata: yedek uyarısı gönderilemedi${code}`);
    return 1;
  } finally {
    await app?.close();
  }
}

process.exitCode = await main();
