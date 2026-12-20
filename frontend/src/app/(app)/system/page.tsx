'use client';

import { useQuery } from '@tanstack/react-query';
import { HeartPulse } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { bff } from '@/lib/api';

interface Health {
  data: { status: string; database: 'up' | 'down'; queue: 'up' | 'down' };
}

export default function SystemPage() {
  const health = useQuery({
    queryKey: ['system', 'health'],
    queryFn: () => bff<Health>('health'),
    refetchInterval: 30_000,
    retry: false,
  });
  const h = health.data?.data;
  const cards = [
    {
      name: 'PostgreSQL',
      ok: health.isError ? false : h ? h.database === 'up' : null,
      detail: h
        ? h.database === 'up'
          ? 'Veritabanı bağlantısı çalışıyor'
          : 'Veritabanına ulaşılamıyor'
        : health.isError
          ? 'Sağlık kontrolü yanıt vermedi'
          : 'Kontrol ediliyor…',
    },
    {
      name: 'Redis / Kuyruk',
      ok: h ? h.queue === 'up' : null,
      detail: h
        ? h.queue === 'up'
          ? 'Arka plan işleri çalışıyor'
          : 'Kuyruk bağlantısı yok; arka plan işleri bekler'
        : 'Kontrol ediliyor…',
    },
  ];
  return (
    <div>
      <PageHeader
        title="Yedekleme & Sistem"
        description="Sunucu sağlığı (30 saniyede bir yenilenir)."
      />
      <ul className="grid gap-4 md:grid-cols-2">
        {cards.map((c) => (
          <li key={c.name} className="saas-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[15px] font-bold">{c.name}</h2>
              <HeartPulse
                className={`size-5 ${c.ok === null ? 'text-[var(--text-muted)]' : c.ok ? 'text-[var(--finance-green)]' : 'text-[var(--danger-red)]'}`}
                aria-hidden
              />
            </div>
            <p className="mt-2 text-sm text-[var(--text-muted)]">{c.detail}</p>
          </li>
        ))}
      </ul>
      <section className="saas-card mt-6 p-5" aria-label="Yedekleme">
        <h2 className="font-display text-[15px] font-bold">Yedekleme</h2>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Veritabanı yedekleri sunucu tarafında zamanlanmış işle alınır ve
          şifreli depoya yazılır; son yedek durumu izleme uyarılarıyla takip
          edilir. Panelden elle yedek alma ve yedek listesi henüz yok.
        </p>
      </section>
    </div>
  );
}
