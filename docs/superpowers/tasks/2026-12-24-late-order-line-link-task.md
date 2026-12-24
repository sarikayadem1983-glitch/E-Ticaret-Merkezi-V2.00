# Görev: sonradan içe aktarılan ürünleri eski pazaryeri sipariş satırlarına bağlama

Sorun: `order_items.variant_id` yalnız sipariş ilk içe aktarılırken yazılıyor. Siparişler ürünlerden önce
çekildiyse satırlar kalıcı olarak bağsız kalıyor; ürün bazlı satış, maliyet ve kâr eksik çıkıyor.

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını DEĞİŞTİRME (kabul testleri hazır). Yalnız aşağıdaki dosyaları değiştir. Migration yok.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme. Kod yorumları İngilizce ve kısa.

## Değişiklikler

1. `backend/src/orders/orders.service.ts`
   - `RESERVABLE` yanına `LATE_LINKABLE: ReadonlySet<OrderStatus>` = `delivered`, `returned`, `cancelled`, `unsupplied`.
     Yorum: bu durumlardan `shipped`'e geçilemez, bu yüzden bağlama stok hareketi doğurmaz.
   - `applyChannelPackage` `deps`'ine isteğe bağlı `onLinesLinked?: (count: number) => void`.
   - Yeni özel metot `linkLateLines(tx, order: { id; companyId }, pkg, variantIdsByBarcode): Promise<number>`:
     - `pkg.lines` içinden barkodu `variantIdsByBarcode`'da olan ve `externalLineId`'si dolu satırları al; yoksa
       sorgu yapmadan 0 dön.
     - Her satır için `tx.orderItem.updateMany({ where: { orderId: order.id, externalLineId, variantId: null }, data: { variantId } })`;
       `count` toplamını döndür. Dolu `variantId` asla ezilmez. Yalnız SKU ile tahmin yapılmaz.
     - Toplam > 0 ise `this.audit.record` ile `UPDATE` kaydı (module MODULE, entityType ENTITY, entityId order.id,
       `after: { linkedLines: toplam }`), aynı `tx` ile.
   - `applyChannelPackage` içinde, yeni içe aktarma dalı DIŞINDA ve `claim.localId !== null` ise (karar `updated`,
     `unchanged` veya `stale` olsun): bu çalıştırmadaki durum geçişi bittikten SONRA siparişin son durumu
     `LATE_LINKABLE` içindeyse `linkLateLines` çağır. Dönüş değerleri (`unchanged`/`updated`/`status_changed`/
     `status_refused`) ve kargo güncelleme davranışı aynen kalır. Yalnız `updated` kararında kargo/durum işlenir.
     Bağlanabilecek satır yoksa `unchanged` sipariş için fazladan sorgu yapma.
   - `onLinesLinked`, yalnız transaction başarıyla commit edildikten sonra ve sayı > 0 ise çağrılır.
   - Metodun doküman yorumuna bu davranışı bir cümleyle ekle.
2. `backend/src/sync/sync.types.ts`: `linesUnmatched` altına
   `/** Lines of already imported closed orders linked to a variant that was created later. */ linesLinked?: number;`
3. Dört sipariş senkronunda (`trendyol/trendyol-orders.sync.ts`, `hepsiburada/hepsiburada-orders.sync.ts`,
   `n11/n11-orders.sync.ts`, `amazon/amazon-orders.sync.ts`) `applyChannelPackage` çağrısına
   `onLinesLinked: (n) => { ctx.stats.linesLinked = (ctx.stats.linesLinked ?? 0) + n; }`.
4. `frontend/src/lib/integrations.ts`: `linesUnmatched` satırının altına `['linesLinked', 'sonradan bağlanan satır'],`
   (tip gerekiyorsa aynı dosyadaki stats tipine de ekle).
5. `docs/API_DOCUMENTATION.md` `(orders|claims)-pull` bölümünde `orders-pull` maddesine bir cümle: kapanmış
   siparişlerin bağsız satırları, ürün sonradan bağlandıysa Trendyol satır kimliğiyle bağlanır; stok hareketi olmaz;
   sayaç `linesLinked`; yalnız çekme penceresindeki (en çok 14 gün) siparişler.

Kabul: `trendyol-orders.sync.spec.ts` ve `test/trendyol-orders.e2e-spec.ts` (Claude çalıştırır).
