'use client';

import { DatabaseBackup, HeartPulse } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { BACKUPS, HEALTH, type BackupRow } from '@/services/ops';

export default function SystemPage() {
  const [rows, setRows] = useState<BackupRow[]>(BACKUPS);
  const manual = () => {
    const now = new Date();
    setRows((r) => [
      {
        id: `m${r.length}`,
        at: now.toLocaleString('tr-TR', {
          dateStyle: 'short',
          timeStyle: 'short',
        }),
        kind: 'Manuel',
        sizeMb: 0,
        status: 'Başarılı',
        location: 'Önizleme (gerçek yedek alınmadı)',
      },
      ...r,
    ]);
    toast.info(
      'Önizleme: gerçek yedek alınmadı. Yedekleme sonraki aşamada bağlanacak.',
    );
  };
  return (
    <div>
      <PageHeader
        title="Yedekleme & Sistem"
        description="Sunucu sağlığı ve yedek geçmişi."
        actions={
          <Button onClick={manual}>
            <DatabaseBackup className="size-4" aria-hidden /> Şimdi Manuel Yedek
            Al
          </Button>
        }
      />
      <p className="mb-4 rounded-lg bg-[var(--warn-amber-soft)] px-3 py-2 text-xs text-[var(--warn-amber-text)]">
        Önizleme: değerler örnek veridir.
      </p>
      <ul className="grid gap-4 md:grid-cols-3">
        {HEALTH.map((h) => (
          <li key={h.name} className="saas-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[15px] font-bold">{h.name}</h2>
              <HeartPulse
                className={`size-5 ${h.ok ? 'text-[var(--finance-green)]' : 'text-[var(--danger-red)]'}`}
                aria-hidden
              />
            </div>
            <p className="mt-2 text-sm text-[var(--text-muted)]">{h.detail}</p>
          </li>
        ))}
      </ul>
      <div className="saas-card mt-6 overflow-x-auto">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Tarih</th>
              <th>Tür</th>
              <th>Boyut</th>
              <th>Durum</th>
              <th>Konum</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td className="tabular-nums">{b.at}</td>
                <td>{b.kind}</td>
                <td className="tabular-nums">{b.sizeMb} MB</td>
                <td>
                  <span className="rounded-full bg-[var(--finance-green-soft)] px-2 py-0.5 text-xs font-medium text-[var(--finance-green-text)]">
                    {b.status}
                  </span>
                </td>
                <td>{b.location}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
