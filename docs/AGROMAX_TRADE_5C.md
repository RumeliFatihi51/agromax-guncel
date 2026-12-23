# AgroMax 5C · Ticaret sonrası

B2B Ticaret Merkezi → Ticaret sonrası altında Pazarlık odaları, Emanet ve teslimat, Hakemlik ve Bölgesel fiyatlar bulunur. İlan ayrıntısı odayı, 5B kontrat listesi emanet kaydını açar. Bir mesaj yalnızca aynı oda ve ilan için 5A güvenlik incelemesini ve finans onayını geçmiş 5B teklifini taşıyabilir. Teslim belgeleri işletme oturumu üzerinden indirilir.

## Para ve teslim kayıtları

Emanet defteri yerel simülasyonda çalışır. Kullanıcı iki imzalı sözleşme özeti ve ödeme planından sonra yerel fon kaydını işler. Kalite baremi olan işlemlerde üst tutar, birim fiyatın izinli tavanından hesaplanır. Net teslim kaydını iki taraf ayrı yetkiyle kaydeder ve kabul eder. TL tutarları tam sayı kuruş olarak saklanır. Ödeme ve iade hareketleri kaynağı ve hedefi olan borç/alacak çiftleri olarak yazılır. Fon, elde tutulan, dondurulan, serbest ve iade edilen toplamla eşleşir.

Kullanılabilir ödeme aşamaları tek kapanış veya %20/%70/%10 örneğidir. Eksper kararı, dondurulan tutarın alıcı ve satıcıya dağılımını kaydeder. Hakem olmak için hakem izin listesindeki bağımsız bir doğrulanmış kurumda finans rolü gerekir. Kararı ikinci finans kullanıcısı onaylar. Maker güncel TOTP koduyla aynı komutu tamamlar. Normal finans işlemleri 5A eşiğini kullanır. PostgreSQL işlem kilidi, komut anahtarı ve borç/alacak kısıtları yeniden gönderilen ödemeyi engeller.

5C sağlayıcı kontratı doğrulanmış ödeme bildirimi için ayrıdır. Banka veya ödeme kuruluşu bağlantısı tamamlanmamıştır. Kooperatif havuzu ve kapasite rezervasyonları 5B akışını kullanır.

## Kanıt ve fiyat

Hakem açılışında sözleşme, paylaşıma izinli saha kanıtı özetleri, belgeler ve ilgili odanın mesaj sıra numarası dondurulur. Sonradan eklenen kanıtlar olay zincirinde izlenir. Yorum için kabul edilmiş teslimat ve kapanan kayıt gerekir. İşletmenin puanı, 5A geçmişine kabul edilmiş 5C işlemlerini ekler.

Fiyat görünümü 30 veya 90 tamamlanmış günün ürün, bölge ve sınıfına göre anonim fiyat bandını verir. Örneklemde en az beş farklı alıcı ve beş farklı satıcı gerekir. Doğrulama fiyat farkının iki grubu da bağımsız eşikleri geçmelidir. En iyi %10 karşılaştırması için en az 50 satıcı ve yeterli bağımsız lider kümesi gerekir. Kıyas simülasyon defterinde kapanmış kayıtlara dayanır. Takip, fiyat grupları ve daha önce doğrulanmış işlem yapılmış işletmelerle sınırlıdır.

## Doğrulama

Gerçek PostgreSQL fixture çalıştırmak için `node data/regional-pg-run/verify-market.mjs`. Tarayıcı kontrolleri `e2e/trade-settlement.spec.ts`, yerel Windows kontrolü `e2e/water-pilot-windows.spec.ts` içindedir. Güncel masaüstü paketinin yanındaki desktop ve workspace klasörleri paketle birlikte taşınır.
