'use client';

import { usePathname } from 'next/navigation';
import { NavIcon } from '@/components/shell/nav-icon';
import { MotionToggle, WaveBand } from '@/components/shell/wave-band';
import { sectionKeyFor } from '@/lib/nav-groups';
import { isNavIcon } from '@/lib/nav-icons';

/** Sayfa başlığı: Komuta Merkezi'nin dalgalı bandında, menüdeki bölüm ikonuyla. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const icon = pathname.startsWith('/ai-assistant') ? 'ai' : (sectionKeyFor(pathname) ?? '');
  return (
    <WaveBand>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-[1_1_320px] items-center gap-4">
          {isNavIcon(icon) && (
            <span
              aria-hidden
              className="hidden size-14 shrink-0 place-items-center rounded-xl bg-[var(--band-tile)] text-[#fdba74] sm:grid"
            >
              <NavIcon name={icon} className="size-7" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-[28px] leading-tight font-bold text-balance break-words text-white">
              {title}
            </h1>
            {description && (
              <div className="mt-1.5 max-w-[80ch] text-sm text-[#e2ebe6] [&_.text-muted-foreground:not(.bg-muted)]:text-[#e2ebe6]">
                {description}
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 [&_[data-variant=destructive]]:bg-white [&_[data-variant=destructive]]:hover:bg-red-50">
          {actions}
          <MotionToggle iconOnly />
        </div>
      </div>
    </WaveBand>
  );
}

export function CompanyStatus({ active }: { active: boolean }) {
  return (
    <span
      className={
        active
          ? 'inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200'
          : 'inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border'
      }
    >
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${active ? 'bg-emerald-600' : 'bg-muted-foreground'}`}
      />
      {active ? 'Aktif' : 'Pasif'}
    </span>
  );
}
