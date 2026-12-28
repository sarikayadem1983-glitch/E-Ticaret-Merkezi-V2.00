'use client';

import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { NavIcon } from '@/components/shell/nav-icon';
import { AI_PANEL_LABEL, aiPanelUrl } from '@/lib/ai-panel';
import {
  NAV_SECTIONS,
  NAV_TOP,
  searchNav,
  visibleSections,
  type NavAccess,
  type NavBadge,
  type NavSection,
} from '@/lib/nav-groups';
import { isNavIcon } from '@/lib/nav-icons';

const ROW =
  'flex min-h-11 items-center gap-2 border-t border-[var(--border-table)] py-1 text-[15px] hover:text-[#c2410c] focus-visible:outline-3 focus-visible:outline-[#f97316]';

/** Üyenin açabildiği bütün menü sayfaları, bölüm kartları halinde. */
export function Portals({
  access,
  badges,
}: {
  access: NavAccess;
  badges: Record<NavBadge, number>;
}) {
  const [query, setQuery] = useState('');
  const panelUrl = aiPanelUrl();
  const ai: NavSection = {
    key: 'ai',
    area: '',
    label: 'Yapay zekâ',
    items: [
      ...NAV_TOP.filter((i) => i.href === '/ai-assistant'),
      ...(panelUrl ? [{ href: panelUrl, label: AI_PANEL_LABEL }] : []),
    ],
  };
  const sections = searchNav([...visibleSections(NAV_SECTIONS, access), ai], query);
  return (
    <section aria-label="Tüm portallar" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">Tüm portallar</h2>
        <div className="flex w-full min-w-0 items-center gap-3 sm:ml-auto sm:w-auto">
          <label htmlFor="sayfa-bul" className="shrink-0 text-[15px] font-semibold">
            Sayfa bul
          </label>
          <input
            id="sayfa-bul"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="fatura, stok, buybox"
            className="h-[46px] w-full min-w-0 rounded-lg border border-[#94a3b8] bg-white px-3.5 text-base text-[var(--text-primary)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#f97316] sm:w-[300px]"
          />
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(208px,100%),1fr))] gap-3.5">
        {sections.map((s) => (
          <div key={s.key} className="saas-card px-4 pt-4 pb-2">
            <div className="flex items-center gap-2.5 pb-2 text-[#c2410c]">
              {isNavIcon(s.key) && <NavIcon name={s.key} className="size-[22px]" />}
              <h3 className="text-base font-bold text-[var(--text-primary)]">{s.label}</h3>
            </div>
            {s.items.map((i) =>
              i.href === panelUrl ? (
                <a
                  key={i.href}
                  href={i.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${i.label} (yeni sekmede açılır)`}
                  className={ROW}
                >
                  {i.label}
                  <ExternalLink className="ml-auto size-3.5 shrink-0" aria-hidden />
                </a>
              ) : (
                <Link key={i.href} href={i.href} className={ROW}>
                  {i.label}
                  {i.badge && badges[i.badge] > 0 && (
                    <strong className="num ml-auto text-[#c2410c]">{badges[i.badge]}</strong>
                  )}
                </Link>
              ),
            )}
          </div>
        ))}
      </div>
      {sections.length === 0 && (
        <p role="status" className="text-[15px]">
          Bu adla bir sayfa yok.
        </p>
      )}
    </section>
  );
}
