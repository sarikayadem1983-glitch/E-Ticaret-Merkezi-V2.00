import {
  marketplaceFor,
  MARKETPLACES,
  type MarketplaceCode,
} from '@/lib/marketplaces';
import { cn } from '@/lib/utils';

/** Tüm ekranlarda pazaryerini kurumsal renginde 24x24 simgeyle gösteren tek bileşen. */
export function MarketplaceBadge({
  code,
  channel,
  showName = false,
  className,
}: {
  code?: MarketplaceCode;
  /** Backend kanal metni; `code` yoksa buradan çözülür. */
  channel?: string | null;
  showName?: boolean;
  className?: string;
}) {
  const info = code ? MARKETPLACES[code] : marketplaceFor(channel);
  if (!info) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-2 text-xs text-muted-foreground',
          className,
        )}
      >
        <span
          aria-hidden
          className="grid size-6 place-items-center rounded-md bg-slate-200 text-[9px] font-bold text-slate-600"
        >
          ?
        </span>
        {showName && (channel ?? '—')}
      </span>
    );
  }
  const small = info.abbr.length > 2;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span
        role="img"
        aria-label={info.name}
        title={info.name}
        className="relative grid size-6 shrink-0 place-items-center rounded-md font-bold leading-none"
        style={{
          background: info.bg,
          color: info.fg,
          fontSize: small ? 8 : 11,
        }}
      >
        {info.code === 'ozon' ? (
          <span className="grid size-[18px] place-items-center rounded-full border border-white text-[7px]">
            {info.abbr}
          </span>
        ) : info.code === 'shopier' ? (
          <span className="relative">
            <svg
              viewBox="0 0 24 24"
              className="size-[18px]"
              fill="none"
              stroke="#fff"
              strokeWidth="1.8"
              aria-hidden
            >
              <path d="M5 8h14l-1 12H6L5 8Z M9 8a3 3 0 0 1 6 0" />
            </svg>
            <span className="absolute inset-0 grid place-items-center pt-1 text-[8px] font-bold">
              S
            </span>
          </span>
        ) : (
          info.abbr
        )}
        {info.code === 'hepsiburada' && (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 size-2 rounded-full border border-white"
            style={{ background: '#7723DB' }}
          />
        )}
        {info.code === 'amazon' && (
          <svg
            aria-hidden
            viewBox="0 0 24 6"
            className="absolute bottom-[3px] left-1/2 h-1.5 w-4 -translate-x-1/2"
            fill="none"
            stroke="#FF9900"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <path d="M2 2c6 3 14 3 19-1M18 0.5l3.5 0.8-0.8 3" />
          </svg>
        )}
      </span>
      {showName && <span className="text-sm text-foreground">{info.name}</span>}
    </span>
  );
}
