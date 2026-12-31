'use client';

import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { MARKETPLACE_ORDER } from '@/lib/marketplaces';

const SWATCHES: { group: string; items: [string, string][] }[] = [
  {
    group: 'Zemin ve metin',
    items: [
      ['--bg-canvas', '#F1F7ED'],
      ['--bg-surface', '#FFFFFF'],
      ['--border-default', '#D3E4C9'],
      ['--border-table', '#E4EFDD'],
      ['--text-primary', '#0F172A'],
      ['--text-body', '#334155'],
      ['--text-muted', '#566A5A'],
    ],
  },
  {
    group: 'Aksiyon (turuncu)',
    items: [
      ['--accent-orange', '#F97316'],
      ['--accent-orange-hover', '#EA580C'],
      ['--accent-orange-soft', '#FFF7ED'],
    ],
  },
  {
    group: 'Finans (yeşil)',
    items: [
      ['--finance-green', '#10B981'],
      ['--finance-green-dark', '#059669'],
      ['--finance-green-soft', '#ECFDF5'],
      ['--finance-green-text', '#047857'],
    ],
  },
  {
    group: 'Uyarı ve tehlike',
    items: [
      ['--warn-amber', '#F59E0B'],
      ['--warn-amber-soft', '#FFFBEB'],
      ['--warn-amber-text', '#B45309'],
      ['--danger-red', '#EF4444'],
      ['--danger-red-dark', '#DC2626'],
      ['--danger-red-soft', '#FEF2F2'],
    ],
  },
  {
    group: 'Yapay zeka',
    items: [
      ['--ai-indigo', '#6366F1'],
      ['--ai-indigo-soft', '#EEF2FF'],
      ['--ai-indigo-text', '#4338CA'],
    ],
  },
  {
    group: 'Grafik (yeşil)',
    items: [
      ['--chart-1', '#6EB957'],
      ['--chart-2', '#426E61'],
      ['--chart-bar', '#95B27B'],
      ['--chart-track', '#E6F1DF'],
      ['--wave-soft', '#E8F3E1'],
    ],
  },
  {
    group: 'Koyu yeşil bant',
    items: [
      ['--band', '#1F3F3F'],
      ['--band-wave-1', '#244646'],
      ['--band-wave-2', '#294E4E'],
      ['--band-wave-3', '#2D5555'],
      ['--band-tile', '#375F5F'],
      ['--band-tile-hover', '#3C6464'],
      ['--band-belt', '#142A2A'],
      ['--band-line', '#8FB0A8'],
    ],
  },
];

const CSS_BLOCK = `:root {\n${SWATCHES.flatMap((g) => g.items)
  .map(([k, v]) => `  ${k}: ${v};`)
  .join('\n')}\n}`;

const TAILWIND_BLOCK = `// tailwind.config.js (v3 biçimi; bu projede Tailwind v4 @theme kullanılır)
module.exports = {
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Plus Jakarta Sans', 'Inter', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        canvas: '#F1F7ED',
        accent: { DEFAULT: '#F97316', hover: '#EA580C', soft: '#FFF7ED' },
        finance: { DEFAULT: '#10B981', dark: '#059669', soft: '#ECFDF5', text: '#047857' },
        warn: { DEFAULT: '#F59E0B', soft: '#FFFBEB', text: '#B45309' },
        danger: { DEFAULT: '#EF4444', dark: '#DC2626', soft: '#FEF2F2' },
        ai: { DEFAULT: '#6366F1', soft: '#EEF2FF', text: '#4338CA' },
      },
    },
  },
};`;

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} kopyalandı.`);
  } catch {
    toast.error('Kopyalanamadı; panoya erişim izni yok.');
  }
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="saas-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--border-default)] px-4 py-2">
        <h3 className="font-display text-sm font-bold">{title}</h3>
        <button
          type="button"
          onClick={() => void copy(code, title)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--accent-orange-hover)] hover:bg-[var(--accent-orange-soft)]"
        >
          <Copy className="size-3.5" aria-hidden /> Kopyala
        </button>
      </div>
      <pre className="max-h-72 overflow-auto bg-slate-900 p-4 font-mono text-xs text-slate-200">
        {code}
      </pre>
    </div>
  );
}

export default function UiKitPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasarım Sistemi (UI Kit)"
        description="Renk kartelası, pazaryeri simgeleri ve kopyalanabilir stil blokları."
      />
      {SWATCHES.map((g) => (
        <section key={g.group} aria-label={g.group}>
          <h2 className="font-display mb-2 text-[15px] font-bold">{g.group}</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {g.items.map(([name, hex]) => (
              <li key={name}>
                <button
                  type="button"
                  onClick={() => void copy(hex, hex)}
                  aria-label={`${name} ${hex} kopyala`}
                  className="saas-card w-full overflow-hidden text-left transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
                >
                  <span
                    className="block h-14 border-b border-[var(--border-default)]"
                    style={{ background: hex }}
                  />
                  <span className="block px-2.5 py-2">
                    <span className="block truncate font-mono text-xs text-[var(--text-muted)]">
                      {name}
                    </span>
                    <span className="block font-mono text-xs font-semibold">
                      {hex}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-label="Pazaryerleri">
        <h2 className="font-display mb-2 text-[15px] font-bold">
          Pazaryeri simgeleri
        </h2>
        <ul className="saas-card flex flex-wrap gap-5 p-4">
          {MARKETPLACE_ORDER.map((code) => (
            <li key={code}>
              <MarketplaceBadge code={code} showName />
            </li>
          ))}
        </ul>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <CodeBlock title="globals.css" code={CSS_BLOCK} />
        <CodeBlock title="tailwind.config.js" code={TAILWIND_BLOCK} />
      </div>
    </div>
  );
}
