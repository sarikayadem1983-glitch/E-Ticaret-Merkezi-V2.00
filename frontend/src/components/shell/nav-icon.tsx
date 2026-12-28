import { NAV_ICONS, type NavIconName } from '@/lib/nav-icons';
import { cn } from '@/lib/utils';

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-[19px] shrink-0', className)}
    >
      <path d={NAV_ICONS[name]} />
    </svg>
  );
}
