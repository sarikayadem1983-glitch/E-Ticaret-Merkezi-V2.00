'use client';

import { useProductScope } from '@/components/product-scope-provider';
import { BRANDS } from '@/lib/product-scope';
import { cn } from '@/lib/utils';

export function BrandLogo({
  className,
  inverted = false,
}: {
  className?: string;
  /** White text for the navy sidebar. */
  inverted?: boolean;
}) {
  const brand = BRANDS[useProductScope()];
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span
        aria-hidden
        className="grid size-9 place-items-center rounded-lg bg-brand-orange text-base font-bold text-brand-navy"
      >
        {brand.mark}
      </span>
      <span className="leading-tight">
        <span
          className={cn(
            'block text-[15px] font-semibold',
            inverted ? 'text-white' : 'text-brand-navy',
          )}
        >
          {brand.name}
        </span>
        <span
          className={cn(
            'block text-xs',
            inverted ? 'text-sidebar-foreground/70' : 'text-muted-foreground',
          )}
        >
          {brand.tagline}
        </span>
      </span>
    </div>
  );
}
