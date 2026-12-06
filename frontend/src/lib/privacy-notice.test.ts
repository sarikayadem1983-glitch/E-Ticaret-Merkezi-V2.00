import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRIVACY_NOTICE_SECTIONS, PRIVACY_NOTICE_VERSION } from './privacy-notice';

describe('privacy notice (OPS-05)', () => {
  it('has the same version as the backend, which refuses any other', () => {
    const backend = readFileSync(
      join(import.meta.dirname, '../../../backend/src/legal/privacy-notice.ts'),
      'utf8',
    );
    expect(backend).toContain(`PRIVACY_NOTICE_VERSION = '${PRIVACY_NOTICE_VERSION}'`);
  });

  it('covers the KVKK m.10 headings (controller, purposes, transfer, method, rights)', () => {
    const text = PRIVACY_NOTICE_SECTIONS.map((s) => s.title).join(' ');
    for (const word of ['Veri sorumlusu', 'amaç', 'Aktarım', 'Toplama', 'Haklarınız']) {
      expect(text).toContain(word);
    }
  });
});
