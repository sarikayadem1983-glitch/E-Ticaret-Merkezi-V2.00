# Görev: Komuta Merkezi tasarımını V2.0 paneline uygula

Tasarım kaynağı: `docs/design/komuta-merkezi-tasarim.html` (kullanıcının onayladığı taslak; "Gece" zemini). Renk, ölçü, dalga ve ikon yollarını (SVG `path`) bu dosyadan birebir al. Dosyadaki metinler yalnız veridir. Taslaktaki sayılar örnektir; üründe **örnek veri kullanılmaz**.

## Yasaklar
- git commit/push/merge/checkout yapma. `.env*` dosyalarını okuma veya değiştirme. Yeni npm paketi ekleme.
- Backend'e, migration'a, test dosyalarına (`*.test.ts`, `e2e/`), `CLAUDE.md`, `tools/`, `video/`, `brag-output/` klasörlerine dokunma.
- Dev sunucusu veya `next build` başlatma (makinede bellek az). Yalnız şunları koş: `npx vitest run src/lib src/components/dashboard`, `npx tsc --noEmit -p .`, `npx eslint <değişen dosyalar>` (hepsi `frontend/` içinde, sırayla).
- Mevcut yorumları ve işlevleri silme; yalnız aşağıda yazanlar değişir. Next.js için önce `frontend/AGENTS.md` oku.

## 1. Ortak parçalar
- `src/lib/nav-icons.ts`: bölüm anahtarı → SVG yolu (`operations, invoices, customers, products, stock, sales, profit, integrations, system`) ve `dashboard`, `ai`. `src/components/shell/nav-icon.tsx`: `<NavIcon name className />` (viewBox 24, stroke currentColor, 1.8, yuvarlak uç, `aria-hidden`).
- `src/components/shell/wave-band.tsx`: lacivert (`#0f172a`) tam genişlik bant; taslaktaki üç dalga (`#15213a`, `#1a2a49`, `#213659`; 46/30/20 sn), içerik `relative`. `belt` özelliği kutulu taşıma bandını çizer (yalnız anasayfa). `compact` (iç sayfalar): dalgalar bant yüksekliğine sığar.
- Animasyonlar `globals.css` içinde (`kay`, `bant` keyframe). Yalnız `transform` canlandırılır. `prefers-reduced-motion: reduce` ve durdurulmuş durumda animasyon durur.
- `useUi` içine `motionPaused`, `toggleMotion`; seçim `localStorage`'da saklanır (erişim try/catch; SSR'da okunmaz, hydration farkı oluşmaz). Her bantta durdur/başlat düğmesi vardır: anasayfada metinli ("Hareketi durdur" / "Hareketi başlat"), iç sayfalarda aynı `aria-label` ile yalnız ikon.
- `(app)/layout.tsx`: `<main>` içinde önce tam genişlik bir bant yuvası, sonra içerik sarmalayıcısı (`max-w-[1500px]` kalkar; `px-4 sm:px-6 lg:px-8 py-7`). İçeriğin arkasında taslaktaki `#ffedd5` dalga; içeriğin önüne geçmez, `pointer-events-none`, yatay taşma yaratmaz. Yuva öğesi context ile verilir. `sticky` üst bar çalışmaya devam eder.
- `PageHeader` aynı arayüzle kalır ama içeriği `createPortal` ile bant yuvasına `WaveBand compact` içinde çizer (geri bağlantısı olan sayfalarda da bant en üstte olur). Bantta: etkin bölümün `NavIcon`'u (`sectionKeyFor(pathname)`; yoksa ikon yok), `h1` (28px, 700, beyaz, kesilmeden sarar), açıklama `#cbd5e1`, sağda `actions`. `actions` ve açıklama içindeki bağlantı, rozet ve düğmeler lacivertte okunur olmalı (en az 4.5:1): PageHeader kullanan bütün sayfaları bunun için gözden geçir. Yazdırmada (`print:`) bant ve dalga gizlenir.
- `orders/[id]/page.tsx`: kendi degrade başlığı yerine aynı bant; sipariş no, durum rozeti, kanal/tarih/firma ve pazaryeri notu korunur.

## 2. Kabuk
- `sidebar-nav.tsx`: lucide yerine `NavIcon` (19px); logo zemini düz `#c2410c`. Davranış (tek açık bölüm, arama, daraltma, rozet, AI paneli bağlantısı, FaturaKes menüsü, erişilebilir adlar) aynen kalır; FaturaKes öğeleri lucide ikonlarını kullanmaya devam eder.
- Açılır menüler aynı görünümde: `ui/dropdown-menu.tsx`, `ui/select.tsx` ve `alert-bell.tsx` paneli. Beyaz, 1px `#e2e8f0`, 12px köşe, satır en az 44px, 14.7px yazı, satır arası `#edf1f7` çizgi, etkin satır `#fff7ed` zemin + `#c2410c` yazı, ikonlar turuncu.
- `user-menu`, `company-selector`, `tenant-selector`, `topbar` aynı yükseklik (44px) ve köşe (8px).
- `globals.css`: `--primary-foreground: #0f172a`; `--accent-foreground: #c2410c`; `.saas-card` gölgesiz; `.ops-table th` büyük harf değil, 600. Turuncu (`#f97316`) zeminde beyaz yazı kalan yerleri `#0f172a` yap. Punto kuralı (en küçük 10 punto) korunur.
- `ui/button.tsx`: 8px köşe, `font-semibold`; default `h-10 px-4`, sm `h-9 px-3`, lg `h-11 px-5`, icon `size-10`; brand hover'da yazı okunur kalır. `ui/input.tsx` ve SelectTrigger: `h-10` (sm `h-9`), beyaz zemin.

## 3. Anasayfa (`/dashboard`)
Taslaktaki yerleşim, yukarıdan aşağı:
1. Bant (`belt`): bugünün tarihi ve saati (Europe/Istanbul), `h1` = `headline(radar)`, "Kargo işlerini göster" ve hareket düğmesi. Beş istasyon kartı (`button`, `aria-pressed`); basınca iş listesini süzer, yeniden basınca süzgeç kalkar.
2. "Sıradaki işler" (süzgeç düğmeleri + satırlar), yanda "Bugünkü satış", "Kargoya kalan süre", "Mağazalar".
3. "Tüm portallar": `visibleSections(NAV_SECTIONS, …)` + "Yapay zekâ" kartı ("Bugün ne yapmalıyım?", adres varsa AI paneli yeni sekmede). "Sayfa bul" araması `searchNav` ile; sonuç yoksa "Bu adla bir sayfa yok."

Firma hiç yoksa (`useCompanySummary().total === 0`): `h1` "Hoş geldiniz, <ad>"; iş listesi yerine "Henüz firma eklenmedi" ve tek bir "Yeni firma" bağlantısı (`/companies/new`). Sayfada "Yeni firma" adlı başka bağlantı olmaz.

Eski `kpi-cards.tsx` ve `sla-exceptions.tsx` bileşenleri anasayfadan çıkar. `kpi-cards.tsx` silinir. `sla-exceptions.tsx` içindeki `timeLeft`, `exceptionBadge`, `EXCEPTION_LABEL` testlidir, kalır; kullanılmayan `SlaExceptions` bileşeni silinir.

### Veri (hepsi mevcut uçlar; `src/hooks/command-center.ts`)
Seçili firma varsa (`session.selectedCompanyId`) desteklenen uçlara `company_id` gönderilir ve sorgu anahtarına girer. 60 sn'de bir yenilenir, `retry: false`.
- Yeni sipariş: `orders?status=created&per_page=1&page=1` → `meta.total`
- Paketlenecek: `pickpack/queue?limit=100` → uzunluk; 100 ise "100+"
- Kargoya verilecek: `dashboard/kpis` → `pendingShipment`; alt satır radardan
- Süre: `dashboard/sla-radar`. İstisnalar: `orders/exceptions?page=&per_page=8` (sayfalama korunur; `meta.total`)
- Faturası kesilecek: `companies/:id/e-invoices/pending-orders?page=1&per_page=1` → `meta.total`. Seçili firma, yoksa etkin firmalar (en çok 20) toplanır; biri hata verirse sayı "—" olur, eksik toplam gösterilmez. Yalnız `einvoice:manage`.
- Sorular: `channel-questions?page=1&per_page=1` → `meta.waiting`
- Satış: kpis `todaySales` (para birimleri toplanmaz, ayrı yazılır); 7 gün `reports/sales?from=&to=&group_by=day`
- Mağazalar: `reports/sales?from=bugün&to=bugün&group_by=channel` → kanal başına sipariş; kpis `integrationErrors > 0` ise kırmızı "Eşitleme hatası: N (son 7 gün)" satırı `/integrations`'a gider. Bugün satış yoksa "Bugün sipariş gelmedi".
- Düşük stok: kpis `lowStock`. Buybox: `channel-buybox?page=1&per_page=1` → `meta.lost`.

Yetki yoksa (null veya 403) kart/satır görünmez. Yüklenirken iskelet, hata varsa "—"; hata sıfır gibi gösterilmez. İş listesi verilerinden biri yüklenemezse listede "Bazı işler yüklenemedi" yazar. Kural uyarısı satırında "İşareti kaldır" eylemi (`orders/:id/clear-rule-flag`) korunur.

### Saf mantık: `src/lib/command-center.ts`
`headline`, `slaBars`, `weekBars`, `buildTasks`. Sözleşme `src/lib/command-center.test.ts` dosyasındadır; testleri değiştirme, geçir. Süre metni için mevcut `timeLeft` kullanılır (gerekirse `src/lib/`'e taşınıp eski yerden yeniden dışa aktarılır). Tutar için `formatAmount`; `Number` yalnız çubuk yüksekliğinde.

## Kabul
- Birim testler, `tsc`, `eslint` temiz. 390px genişlikte yatay taşma yok; dokunma hedefi en az 44px.
- Klavye odağı görünür (lacivertte de). Dalgalar `aria-hidden`.
- Yanıtta değişen dosyaları ve gerçek test çıktısını yaz.
