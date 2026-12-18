import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONE = {
  indigo: 'bg-indigo-50 text-indigo-600',
  orange: 'bg-orange-50 text-orange-500',
  green: 'bg-emerald-50 text-emerald-600',
  sky: 'bg-sky-50 text-sky-600',
  violet: 'bg-violet-50 text-violet-600',
} as const;

export type CardTone = keyof typeof TONE;

/** Rounded icon tile used by the order detail cards. */
export function IconTile({
  icon: Icon,
  tone,
  className,
}: {
  icon: LucideIcon;
  tone: CardTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'flex size-12 shrink-0 items-center justify-center rounded-2xl',
        TONE[tone],
        className,
      )}
    >
      <Icon className="size-6" aria-hidden />
    </span>
  );
}

/** Soft rounded card with an icon tile, a title and free content. */
export function InfoCard({
  icon,
  tone,
  title,
  label,
  children,
  className,
}: {
  icon: LucideIcon;
  tone: CardTone;
  title: string;
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={label ?? title}
      className={cn(
        'flex gap-4 rounded-2xl border bg-card/90 p-5 shadow-sm backdrop-blur-sm',
        className,
      )}
    >
      <IconTile icon={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-brand-navy">{title}</h2>
        <div className="mt-1.5 text-sm">{children}</div>
      </div>
    </section>
  );
}
