import type { MailService } from '../mail/mail.service.js';
import type { MailMessage } from '../mail/mail.transport.js';
import { sendBackupAlert } from './backup-alert.js';

describe('sendBackupAlert (OPS-03)', () => {
  const mailer = () => {
    const sent: MailMessage[] = [];
    const mail = {
      send: async (m: MailMessage) => void sent.push(m),
    } as unknown as MailService;
    return { mail, sent };
  };

  it('mails ALERT_EMAIL that the nightly backup failed and where to look', async () => {
    const { mail, sent } = mailer();

    await expect(sendBackupAlert(mail, 'ops@example.com')).resolves.toBe(true);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('ops@example.com');
    expect(sent[0]!.subject).toContain('yedek');
    expect(sent[0]!.text).toContain('journalctl -u pazarvision-backup');
  });

  it('reports failure when there is nobody to tell', async () => {
    const { mail, sent } = mailer();

    await expect(sendBackupAlert(mail, undefined)).resolves.toBe(false);
    await expect(sendBackupAlert(mail, '')).resolves.toBe(false);

    expect(sent).toHaveLength(0);
  });
});
