'use client';

import { Pause, Play } from 'lucide-react';
import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useUi } from '@/stores/ui';

/** Sayfa içeriğinin üstündeki tam genişlik yuva; yerleşim (`(app)/layout`) verir.
 *  null: yuva henüz hazır değil; undefined: yerleşim yok, bant yerinde çizilir. */
export const BandSlotContext = createContext<HTMLElement | null | undefined>(undefined);

const WAVES = [
  {
    fill: 'var(--band-wave-1)',
    size: 'bottom-[14%] h-[78%] motion-wave-slow',
    d: 'M0 120 C200 20 400 20 600 120 S1000 220 1200 120 S1600 20 1800 120 S2200 220 2400 120 V300 H0Z',
  },
  {
    fill: 'var(--band-wave-2)',
    size: 'bottom-0 h-[68%] motion-wave',
    d: 'M0 150 C100 90 200 90 300 150 S500 210 600 150 S800 90 900 150 S1100 210 1200 150 S1400 90 1500 150 S1700 210 1800 150 S2000 90 2100 150 S2300 210 2400 150 V300 H0Z',
  },
  {
    fill: 'var(--band-wave-3)',
    size: 'bottom-0 h-[40%] motion-wave-fast',
    d: 'M0 110 C200 30 400 30 600 110 S1000 190 1200 110 S1600 30 1800 110 S2200 190 2400 110 V300 H0Z',
  },
];

const BOX_SIZES = [
  [62, 46, 20],
  [46, 34, 60],
  [74, 38, 30],
  [50, 54, 10],
  [58, 40, 70],
  [42, 30, 40],
];

/** Kolilerin aktığı taşıma bandı (süs). */
function Belt() {
  return (
    <div aria-hidden className="relative -mx-4 h-[84px] overflow-hidden sm:-mx-6 lg:-mx-8">
      <div className="motion-belt absolute bottom-6 left-0 grid w-[200%] grid-cols-12 items-end">
        {Array.from({ length: 12 }, (_, i) => {
          const [w, h, x] = BOX_SIZES[i % 6];
          const dark = i % 2 === 0;
          return (
            <svg
              key={i}
              width={w}
              height={h}
              viewBox="0 0 60 44"
              preserveAspectRatio="none"
              style={{ marginLeft: x }}
            >
              <path fill={dark ? '#f97316' : '#fdba74'} d="M0 0h60v44H0z" />
              <path fill={dark ? '#c2410c' : '#ea8a3a'} d="M42 0h18v44H42z" />
              <path fill="#fff7ed" d="M24 0h9v17h-9zM6 30h14v8H6z" />
            </svg>
          );
        })}
      </div>
      <div className="absolute inset-x-0 bottom-0 h-6 bg-[var(--band-belt)]" />
      <div className="motion-belt absolute bottom-[9px] left-0 h-[5px] w-[200%] bg-[repeating-linear-gradient(90deg,#5f8480_0_calc(100%/96),transparent_calc(100%/96)_calc(100%/48))]" />
    </div>
  );
}

/** Dalga hareketini bütün sayfalarda durdurur; seçim bu tarayıcıda saklanır. */
export function MotionToggle({ iconOnly = false }: { iconOnly?: boolean }) {
  const { motionPaused, toggleMotion } = useUi();
  const text = motionPaused ? 'Hareketi başlat' : 'Hareketi durdur';
  const Icon = motionPaused ? Play : Pause;
  return (
    <button
      type="button"
      onClick={toggleMotion}
      aria-label={iconOnly ? text : undefined}
      title={iconOnly ? text : undefined}
      className={cn(
        'inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-[var(--band-line)] text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#f97316]',
        iconOnly ? 'w-11' : 'px-4',
      )}
    >
      {iconOnly ? <Icon className="size-4" aria-hidden /> : text}
    </button>
  );
}

/** Koyu yeşil dalgalı bant. Nerede çağrılırsa çağrılsın sayfanın en üstünde, tam genişlikte çizilir. */
export function WaveBand({ belt = false, children }: { belt?: boolean; children: React.ReactNode }) {
  const slot = useContext(BandSlotContext);
  if (slot === null) return null;
  const band = (
    <div className="relative overflow-hidden bg-band text-white print:hidden">
      {WAVES.map((w) => (
        <svg
          key={w.fill}
          aria-hidden
          viewBox="0 0 2400 300"
          preserveAspectRatio="none"
          className={cn('absolute left-0 w-[200%] max-w-none', w.size)}
        >
          <path fill={w.fill} d={w.d} />
        </svg>
      ))}
      <div
        className={cn(
          'relative flex flex-col px-4 sm:px-6 lg:px-8',
          belt ? 'gap-7 pt-9' : 'gap-4 py-7',
        )}
      >
        {children}
        {belt && <Belt />}
      </div>
    </div>
  );
  return slot ? createPortal(band, slot) : band;
}
