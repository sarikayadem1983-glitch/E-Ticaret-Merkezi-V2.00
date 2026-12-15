# AIE-02 ilk dilim: salt-okunur günlük çalışma paneli

Kullanıcı 14.12.2026'da prototipten hareketle mevcut projeye bağlı, yalnız verileri okuyup öneri hazırlayan sürümü yetkilendirdi. Claude ile koordinasyon veya Claude'un çalışma ağacında değişiklik gerekmez.

## Kapsam

`/ai-assistant` mevcut oturumun seçili firmasını kullanır. Firma seçilmediyse sorgu yapılmaz. Mevcut BFF üzerinden yalnız `GET companies/:id`, `GET reports/stock?company_id=...&days=30` ve `GET imports/products/jobs?company_id=...` okunur. Yeni endpoint, BFF allowlist değişikliği, migration veya backend değişikliği yoktur. İzinler backend tarafından uygulanır; yetkisiz kaynak eksik veri diye gösterilmez.

Stoksuz varyantlar, izin verilen maliyet eksikliği toplamı ve son 20 içe aktarmadaki durma/satır hataları açıklanır. Her öneri kaynak ve kapsam içerir. Yeni kâr hesabı, kesin tükenme tarihi veya hakediş farkı uydurulmaz. Bağlantılar mevcut inceleme ekranlarına gider, yazma veya yeniden deneme isteği gönderilmez. Sohbet yerine mevcut önerilere dayalı soru/cevap açıklamaları vardır; dış LLM çağrısı ve veri aktarımı yoktur. Bu dilim AIE-02'nin tam LLM sohbet görevinin tamamlanması sayılmaz.

## İzolasyon ve hata davranışı

Sorgu anahtarı tenant, kullanıcı, izin parmak izi ve firma içerir. Bekleyen/yenilenen/geçersiz oturumda eski veri gösterilmez; firma değişiminde panel yeniden kurulur; eski sonuç placeholder olarak kullanılmaz. İki okuma kaynağından biri bozulursa diğeri gösterilir ve kapsam eksikliği belirtilir. 403/404 ayrı sabit durum; ayrıntılı hata gövdesi kullanıcıya veya LLM'ye aktarılmaz. Firma kimliği sunucu yanıtında tekrar doğrulanır. Tüm metin React tarafından kaçırılır; HTML çalıştırılmaz.

## Doğrulama ve teslim

Önce başarısız test: yalnız izinli GET yolları, kaynaklar arası firma karışması, eksik/yetkisiz/bozuk kaynak, soru yanıtı. Sonra gerçek React panel testi: oturum yenilenirken veri gizleme, firma değişimi, yükleniyor/hata/boş durum, yazma çağrısı olmaması. Lint, typecheck, frontend tam test paketi, izole production build ve Playwright (mock BFF ile panel entegrasyonu). Mevcut backend yetkileri değiştirilmediğinden canlı DB'ye veya Docker'a gerek yok. Tenant/izin arayüzü için CRITICAL bağımsız inceleme gerekir. Merge ve deploy kapsam dışı.

## Son doğrulama — 2026-12-15

PR #274. İlgili 17/17, tam frontend 363/363 (37 dosya; tek worker, yerel testTimeout 20 sn), typecheck ve varsayılan Turbopack production build geçti. Tam lint 0 hata; değişmeyen http.test.ts dosyasında 2 uyarı. Varsayılan 5 sn test koşusunda değişmeyen xlsx-to-csv testi süre sınırına takıldı; repo sınırı değiştirilmedi. Production server + mevcut TLS proxy + geçici yerel sertifika üzerinde mock-BFF Playwright 1/1 geçti; mobile width kontrolü dahil. Canlı backend/DB yetkilendirmesi bu tarayıcı testiyle kanıtlanmaz. Bağımsız incelemede iki P2 (tutarsız stok ve kaynak 401'in yutulması) regresyon testiyle kapatıldı; aynı inceleyici tekrar baktı, engelleyici yok. Dev/prod DB, migration, merge ve deploy yok.
