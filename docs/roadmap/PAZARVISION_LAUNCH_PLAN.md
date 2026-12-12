# E-Ticaret Merkezi V2.0 (PazarVision) — Canlıya Çıkış ve Pilot Planı

> **Durum:** Kullanıcı onaylı aktif canlıya çıkış planı (2026-12-11).  
> **Kapsam kararları:** Ürünler & AI Ürün Yükleme Portalı, Kâr/Zarar Analizi, Kampanya Yönetimi ve E-Ticaret Ön Muhasebesi çekirdek kapsamda tutulur. Sosyal Medya Yönetimi ve Pazaryeri Müşteri Soru-Cevap Kutusu çekirdekten ayrı modüller/ürünler olarak dışarıda bırakılmıştır.  
> **Ödeme sağlayıcısı kararı:** `iyzico` (Hosted Checkout, PCI-DSS SAQ-A).  
> **Görevlerin tek kaynağı:** [TASK_REGISTER.md](TASK_REGISTER.md) · **Anlık durum:** [PROJECT_STATUS.md](PROJECT_STATUS.md).

---

## Faz 1 — Canlıya Çıkış ve Pilot Kabul Tablosu (`pazarvision.com.tr`)

| İş | Kapsam | Tamamlanma ölçütü | Mevcut durum (2026-12-11) |
|---|---|---|---|
| **`OPS-03` · Canlı ortam** | `pazarvision.com.tr`, canlı dağıtım, servis izleme, kritik hata uyarıları, yedekleme ve geri yükleme provası | Canlı ortam çalışıyor, test yedeği geri yüklenebiliyor ve kritik hata uyarısı sorumluya ulaşıyor. | `IN-PROGRESS` (dev yedek/prova tamam; prod sunucu, alan adı ve izleme/alarm kurulumu bekliyor) |
| **`INF-14..17` / `USR-20` · Güvenlik ve 2FA** | Güvenlik görevleri, 2FA, firma bazlı yetkiler ve hassas işlem kayıtları | Pilot kullanıcı yalnızca yetkili olduğu firmaya erişebiliyor. Güvenlik kontrolleri doğrulanıyor. | `IN-PROGRESS` (`INF-15`, `INF-16`, `INF-17`, `USR-20` tamam; `INF-14` `PLANNED`) |
| **`SUB-02` · Abonelik ve erişim** | iyzico ile ilk ödeme, yenileme, başarısız ödeme, iptal, paket değişikliği ve erişim kuralları. PazarVision'ın kendi abonelik faturası bu akışta oluşturulur. | Başarılı ödeme aboneliği etkinleştiriyor. Yenileme, başarısız ödeme ve iptal senaryoları erişimi tanımlı kurallara göre güncelliyor. | `IN-PROGRESS` (iyzico backend adaptörü + `SUB-03` billing döngüsü hazır; self-servis `/plan` UI & BFF PR #207 merge edildi; kalan: iyzico sandbox/canlı anahtar doğrulaması ve abonelik faturası akışı) |
| **Trendyol · Firma kurulumu ve canlı senkron** | Firma oluşturma, mağaza bağlantı testi, ilk ürün ve sipariş aktarımı, SKU eşleştirme, stok ayırma ve senkron hatalarını panelde gösterme | Pilot firma kendi mağazasını bağlayıp ilk canlı siparişi panelde görüyor. | `IN-PROGRESS` (`INT-TY-03` kodu tamam; `INT-TY-01b-2` yeni ürün oluşturma ve pilot mağaza canlı doğrulaması bekliyor) |
| **`EFT-01` · Canlı fatura oluşturma** | Siparişten e-Fatura veya e-Arşiv oluşturma, PDF'e erişim ve fatura durumunu izleme | Sipariş için doğru belge oluşturuluyor. Aynı işlem tekrarlandığında ikinci fatura oluşmuyor. | `IN-PROGRESS` (motor + `EFT-02` tamam; özel entegratör stage/canlı anahtar denemesi bekliyor) |
| **`EFT-03` · İptal ve iade faturası** | Tam ve kısmi iptal/iade, fatura durumu, iade belgesi ve ürünün durumuna göre stok düzeltmesi | Operatör sipariş, fatura ve stok hareketini aynı kayıttan takip edebiliyor. | `DONE-MERGED` (PR #194 `45b8d18`, dev'de; pilot canlı doğrulaması Faz 1 kapanışında yapılır) |
| **`EFT-04` · Faturanın pazaryerine iletilmesi** | Fatura veya PDF'i Trendyol'a otomatik iletme, kabul/ret sonucunu kaydetme ve başarısız işlemi panelden yeniden deneme | Faturanın Trendyol tarafından kabul edildiği panelde görülüyor. Ret durumunda hata nedeni ve yeniden deneme seçeneği sunuluyor. | `DONE-MERGED` (dev'de; canlı Trendyol kabul/ret denemesi pilot mağaza ile yapılır) |

---

## Faz 2 ve Faz 3 — Çekirdek Büyüme Özeti

- **Faz 2 (Operasyon & Çoklu Pazaryeri):** Hepsiburada, N11, Temu, Amazon adaptörleri · 100×100 termal toplu kargo barkodu & toplama listesi · XML/URL tedarikçi feed (`IMP-03`) · WhatsApp/Telegram günlük özet botu.
- **Faz 3 (Finans, Kârlılık & AI Ticaret Merkezi):** Tam AI Ürün Yükleme Portalı (`AIU-02/03`, `IMG-03`) · Kampanya Kâr Simülatörü (`CMP-02/03`) & Buybox/Repricing · E-Ticaret Ön Muhasebesi (`CRM-03`, `EFT-05`, kargo desi farkı) · AI Asistan (`AIE-01..04`) · Süper Admin & Yük/Güvenlik denetimi (`OPS-04/06/07`).

*(Çekirdek dışı ayrı modüller: Sosyal Medya Yönetimi & AI İçerik Stüdyosu · Pazaryeri Müşteri Soru-Cevap Kutusu.)*
