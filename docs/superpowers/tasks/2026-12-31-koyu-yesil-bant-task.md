# Görev: Lacivert yüzeyler yerine koyu petrol yeşili

Kullanıcı kararı (2026-12-31): lacivert yerine, verdiği görseldeki koyu yeşil (petrol, `#2d5555` ailesi). Turuncu korunur. Mod: FAST (yalnız görünüm).

## Yasaklar
- Kabuk komutu çalıştırma, `node_modules` okuma, git işlemi yapma. `.env*` okuma. Paket ekleme. Test dosyalarına ve backend'e dokunma.
- Yazı renkleri değişmez: `text-brand-navy`, `text-[#0f172a]`, `--brand-navy*`, `--foreground` ve benzerleri aynı kalır. Yalnız koyu ZEMİNLER değişir.
- Mevcut yorumları silme (aşağıda istenen tek kelime dışında).

## 1. `frontend/src/app/globals.css`
`:root` V2.0 bölümüne, `--wave-soft` satırının altına:
`--band: #1f3f3f;` `--band-wave-1: #244646;` `--band-wave-2: #294e4e;` `--band-wave-3: #2d5555;` `--band-tile: #375f5f;` `--band-tile-hover: #3c6464;` `--band-belt: #142a2a;` `--band-line: #8fb0a8;`
`@theme inline` içine, `--color-brand-navy-50` satırının altına: `--color-band: var(--band);`

## 2. `frontend/src/components/shell/wave-band.tsx`
- `WAVES` dolguları sırayla `var(--band-wave-1)`, `var(--band-wave-2)`, `var(--band-wave-3)`.
- Bant `bg-[#0f172a]` → `bg-band`; yol zemini `bg-[#0b1120]` → `bg-[var(--band-belt)]`; yol çizgisi gradyanında `#475569` → `#5f8480`.
- Hareket düğmesi `border-[#64748b]` → `border-[var(--band-line)]`.
- Yorumda "Lacivert dalgalı bant" → "Koyu yeşil dalgalı bant".

## 3. Banttaki kutular
- `frontend/src/app/(app)/dashboard/page.tsx`: `bg-[#22324f]` → `bg-[var(--band-tile)]`, `hover:bg-[#2a3c5e]` → `hover:bg-[var(--band-tile-hover)]`; `text-[#cbd5e1]` → `text-[#e2ebe6]` (iki yer).
- `frontend/src/components/page-header.tsx`: `bg-[#22324f]` → `bg-[var(--band-tile)]`; `#cbd5e1` → `#e2ebe6` (aynı satırdaki iki yer).

## 4. Diğer koyu zeminler
- `frontend/src/components/dashboard/work-list.tsx`: `border-[#0f172a] bg-[#0f172a] text-white` → `border-band bg-band text-white`.
- `frontend/src` altında bütün `bg-brand-navy` sınıfları → `bg-band` (yalnız `bg-`; `text-brand-navy` aynı kalır): companies/page, e-invoices/page, orders/page, profile/page, reports/page, stock/page, (auth)/layout, catalog/bulk-actions, catalog/variant-editor, shell/user-menu, stock/transfer-count-dialog.

## 5. `frontend/src/app/(app)/ui-kit/page.tsx`
`SWATCHES` sonuna "Koyu yeşil bant" grubu: `--band`, `--band-wave-1`, `--band-wave-2`, `--band-wave-3`, `--band-tile`, `--band-tile-hover`, `--band-belt`, `--band-line` (değerler büyük harfle).
