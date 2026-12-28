'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';

const ITEMS = [
  { key: 'rules', href: '/rules', label: 'Otomasyon kuralları' },
  { key: 'automations', href: '/automations', label: 'Fiyat kuralları' },
] as const;

export function RulesTabs({ active }: { active: 'rules' | 'automations' }) {
  return (
    <nav
      aria-label="Kural sayfaları"
      className="mb-5 flex gap-6 border-b border-[var(--border-default)]"
    >
      {ITEMS.map((item) => {
        const current = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={current ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-1 py-2.5 text-sm font-semibold transition-colors',
              current
                ? 'border-brand-orange text-brand-orange'
                : 'border-transparent text-muted-foreground hover:text-brand-navy',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
