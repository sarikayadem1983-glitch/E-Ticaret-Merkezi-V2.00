# Görev: Panel zemini, kartları ve grafiklerinde yeşil palet (turuncu korunur)

Kullanıcı kararı (2026-12-31): turuncu ana renk kalır; yeşil yalnızca zemin, kart ve grafiklerde kullanılır. Mod: FAST (yalnız görünüm).

## Yasaklar
- Kabuk komutu çalıştırma, `node_modules` okuma, git işlemi yapma. `.env*` okuma. Yeni paket ekleme.
- Yalnızca aşağıdaki dosyaları değiştir. Mevcut yorumları silme. Test dosyalarına ve backend'e dokunma.
- Değişmeyecekler: turuncu (`--primary`, `--accent*`, `--brand-*`, `--ring`, `--accent-orange*`, `--sidebar-primary*`), lacivert üst bant (`wave-band.tsx`, `page-header.tsx`), `--finance-green*`, `--warn-*`, `--danger-*`, `--ai-*`, pazaryeri renkleri, `slate` durum rozetleri, `command-center.ts` süre renkleri.

## 1. `frontend/src/app/globals.css`
`:root` içinde yalnız bu değerler değişir:
- `--bg-canvas: #f1f7ed;` `--background: #f1f7ed;`
- `--border-default: #d3e4c9;` `--border: #d3e4c9;` `--border-table: #e4efdd;`
- `--text-muted: #566a5a;` `--muted-foreground: #566a5a;` (yeşil zeminde en az 4.5:1)
- `--secondary: #e6f1df;` `--muted: #e6f1df;`
- `--input: #b9ceae;`
- `--chart-1: #6eb957;` `--chart-2: #426e61;` `--chart-3: #f97316;` `--chart-4: #95b27b;` `--chart-5: #566a5a;`
- `--sidebar-accent: #f1f7ed;` `--sidebar-border: #d3e4c9;`
- V2.0 bölümüne yeni token'lar: `--chart-bar: #95b27b;` `--chart-track: #e6f1df;` `--wave-soft: #e8f3e1;`

`@layer components` içinde sabit renkleri token'a çevir:
- `.saas-card`: `background: var(--bg-surface); border: 1px solid var(--border-default);`
- `.ops-table th`: `color: var(--text-muted); background: var(--muted);` alt çizgi `var(--border-default)`, sağ çizgi `var(--border-table)`
- `.ops-table td`: çizgiler `var(--border-table)` (yazı rengi aynı kalır)
- `.ops-table tbody tr:hover td`: `background: var(--bg-canvas);`

## 2. `frontend/src/components/dashboard/side-cards.tsx`
- 7 günlük grafikte bugün `#f97316` kalır, diğer günler `#94a3b8` yerine `var(--chart-bar)`.
- Süre çubuğunun izi `bg-[#f1f5f9]` yerine `bg-[var(--chart-track)]`.

## 3. `frontend/src/app/(app)/layout.tsx`
- Arka plan dalgası `fill="#ffedd5"` yerine `fill="var(--wave-soft)"`.

## 4. Gri kart içi zeminler
Yalnız şu satırlarda `bg-slate-50` → `bg-[var(--bg-canvas)]`: `(app)/finance/page.tsx` (178 civarı not satırı), `(app)/qa-reviews/page.tsx` (197 civarı kutu), `components/questions/answer-form.tsx` (176 civarı kutu). `(app)/integrations/page.tsx` 154 civarı `bg-slate-50/70` → `bg-[var(--bg-canvas)]`.
Sekme zeminleri `bg-slate-100 p-1` → `bg-muted p-1`: `(app)/buybox/page.tsx` 134 civarı, `(app)/qa-reviews/page.tsx` 116 civarı.

## 5. `frontend/src/app/(app)/ui-kit/page.tsx`
`SWATCHES` içindeki "Zemin ve metin" değerlerini yeni değerlere güncelle (`--bg-canvas`, `--border-default`, `--border-table`, `--text-muted`) ve "Grafik (yeşil)" grubu ekle: `--chart-1`, `--chart-2`, `--chart-bar`, `--chart-track`, `--wave-soft`. Dosyanın aşağısındaki Tailwind bloğunda aynı token'ların eski değerleri varsa onları da güncelle.
