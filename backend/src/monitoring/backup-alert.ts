import type { MailService } from '../mail/mail.service.js';

/**
 * OPS-03. Tells the operator that the scheduled backup failed. Returns false
 * when ALERT_EMAIL is empty, so the caller can fail loudly instead of silently.
 */
export async function sendBackupAlert(
  mail: MailService,
  recipient: string | undefined,
): Promise<boolean> {
  if (!recipient) return false;
  const text =
    'Gecelik yedek başarısız oldu.\nSunucuda bakın: journalctl -u pazarvision-backup';
  await mail.send({
    to: recipient,
    subject: '[E-Ticaret Merkezi] Alarm: yedek başarısız',
    text,
    html: `<pre>${text}</pre>`,
  });
  return true;
}
