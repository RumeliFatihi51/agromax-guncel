# AgroMax · Bölüm 3.1 Bölgesel Tarım Zekâsı

**Çalışma Alanları → Bölgesel Tarım Zekâsı** üzerinden işletme yöneticisi paylaşımı açıkça onaylar. Yetki geri çekildiğinde o işletmenin eski izin sürümüyle kayıtlı katkıları hemen havuz kapsamından çıkar. Yeniden katılan işletme güncel izin sürümüyle yeni kayıt açar.

## Pilot

Pilot, mevcut Trakya kışlık buğdayı kök bölgesi su dengesi raporlarını kullanır. Bugüne ait güncel sınır ve üç günlük fizik tahmini gerekir. Yedi günlük yağış, sıcaklık birikimi ve gerçek sulama geçmişi mevcut pilot kaynaklarından alınır. Toprak sınıfı ve kaynak açıklaması yönetici tarafından kaydedilir. Gelişim evresi ekimden geçen günle yaklaşık olarak sınıflandırılır.

Sistem ürün, evre, toprak sınıfı, yağış, sıcaklık, sulama ve bir derecelik coğrafi hücreyi birlikte eşler. Ham ölçüm ve kaynak kimlikleri işletmenin kendi geçmişinde kalır. Uydu sinyali kendi kalite eşiğiyle, gerçekleşen saha ölçümü ayrı veri kaynağıyla ve mühendis incelemesi ayrı kanıt olarak tutulur. Saha incelemesini yetkili işletme yöneticisi, mühendis adı ve inceleme notuyla kaydeder. Mesleki sicil doğrulaması bu pilotun dışında kalır. Stres sonucu, aynı parsel sınırı ve tahminle eşleşen mevcut kök bölgesi ölçümünden hesaplanır.

## Gizlilik ve zaman

- Dışarı yalnızca sabit eşleştirme grubunun işletme sayısı aralığı, geniş zaman aralığı ve kanıt kanalı aralıkları çıkar. İsimler, sınırlar, konum hücresi, kaynak kayıt kimlikleri ve tekil ölçümler başka işletmeye gösterilmez.
- Bir işletme kümeye bir katkı verir. Hedef işletme katkıda bulunmuş olsa bile en az beş başka işletme kalacak şekilde yayın için en az altı bağımsız işletme gerekir. Uydu gibi bir kanalda altı işaret yoksa kanal sayısı gizlenir.
- UTC Pazartesi kesiminde önceki yedi günün doğrulanmış kayıtları mühürlenir. Ağırlık yedi günde yarılanır. Küme en fazla bir hafta geçerli olduğundan kaynak kanıtı yayın içinde 14 günü aşmaz. Geri çekilme ve sınır değişikliği aynı haftanın özetini tamamen bastırır. Aynı hafta için yeni bir varyant çıkarılmaz.
- Bu kurallar pilotun veri açıklama kontrolüdür. Yeniden kimliklendirme riskini ve ardışık özetlerin birlikte kullanılmasını üretim kabulünde ayrıca değerlendirmek gerekir. [NIST SP 800-188](https://csrc.nist.gov/pubs/sp/800/188/final)

## Ölçüm ve yayın kapısı

Sabit kura göre ayrılan işletmeler sınama örneği oluşturur. Başka işletmelerin kanıtı yalnızca kayda alındığı ve doğrulandığı zamandan sonraki haftanın hesabında kullanılabilir. Aynı ölçüm tekrarlanmaz, aynı işletme-sezondaki sınamalar en az yedi gün ayrılır. Yerel fizik sinyali ile bölgesel sinyal eklenen sürüm aynı doğrulanmış sonuçlara karşı değerlendirilir.

Yayın için en az 12 sınama işletmesi, iki sezon, 40 eşleşme, 20 negatif ve 10 pozitif doğrulama gerekir. Bölgesel sinyal ek pozitif olay yakalamalıdır. Yanlış alarm ve yanlış uyarı oranı en fazla %25 olabilir. Yanlış alarm oranının tek taraflı Wilson üst sınırı da %35’i geçemez. Yeterli örneği olan toprak sınıflarında yanlış alarm oranı yeniden denetlenir. Rapor kaç doğru ve yanlış uyarı olduğunu, ölçüme göre kazanılan süreyi ve iki yöntemin yakaladığı olaylarda aralarındaki süre farkını gösterir.

Yayın kapısı her güncel değerlendirmede uygulanır. Kooperatif Merkezi’nde uygun uyarı önceliği yükseltebilir. Otomatik saha operasyonu veya sulama başlatılmaz. Tarla Zekâsı dayanağı gösterir, Filiz kök bölgesi nem profili kontrolünü önerir. Aynı parsel ve haftada tek uyarı geçmişi açılır. Yerel Windows/web işçisi ve sürekli Terra Brain işçisi, açık rıza ve kayıtlı uygun parsellerde uyarı taraması yapar.

## Kabul kapsamı

200 çiftlik ve 1.000 parsel içeren izole test seti, işletme izolasyonunu, farklı toprak/sulama/hava/evre ayrımını, tazeliği, minimum işletme sayısını, izin geri çekmeyi ve yanlış alarm bastırmasını sınar. Test seti üretim yayını için saha kanıtı olarak kullanılmaz. Gerçek bağımsız çiftlik ve sezon ölçümleri birikene kadar gerçek kullanıcıda yayın kapısının veri beklemesi beklenir.

Sürüm doğrulamasında 115 sunucu testi ve 237 ticari test geçti. Ticari koşuda atlanan iki küme eşzamanlılık testi ayrı, geçici PostgreSQL 16 sunucusunda çalıştırıldı ve geçti. Bölgesel test paketi aynı sunucuda 200 işletme ve 1.000 parsel ile de çalıştırıldı. Yerel PostgreSQL tekrarında `AGROMAX_POSTGRES_DRIVER=pg` ve `AGROMAX_TEST_REGIONAL_POSTGRES` yalnızca döngü adresindeki boş `agromax_regional_test` veritabanına ayarlanır.

1440 ve 390 piksel tarayıcı testlerinde işletme ekranı, Filiz, Kooperatif Merkezi ve yabancı işletme erişim reddi doğrulandı. Aynı örnek senaryo paketlenmiş Windows uygulamasında açıldı. Bölüm 2A–2E için her iki genişlikte toplam 10 tarayıcı testi geçti. Görüntü işçisi etkinleştirilerek çalıştırılan iki çalışma alanı testi de geçti. Paketlenmiş sunucuyla görüntü işçisi kesinti sonrası toparlanma, düzeltme, otomatik eğitim, onay ve geri alma akışlarını tamamladı. Sunucu köprüsü ve Windows’un ticari derlemesi tamamlandı. Windows başlatıcısı paket içindeki `desktop` ve `workspace` klasörleriyle birlikte taşınır.
