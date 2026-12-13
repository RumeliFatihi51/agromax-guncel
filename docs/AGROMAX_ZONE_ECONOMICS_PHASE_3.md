# AgroMax · Bölge ekonomisi ve saha takvimi

Üçüncü adım, bölgenin doğrulanmış su kararını aynı hava ve başlangıç koşullarında karşılaştırılan sulama seçeneklerine bağlar. Sonucu onayla, pompa saatini ayır ve gerçekleşen ölçümle gerçek giderleri ayrı sakla. Çalışma Trakya kışlık buğdayı pilotu ve kayıtlı AgroMax bölgeleriyle sınırlıdır.

## Kullanım

1. **Architect → Tarla Zekâsı → Bölge dijital ikizi** içinden bir bölgeyi aç. Neden analizi altında uygun karar paketinde **Su ve maliyet planına geç** düğmesini kullan. Aynı ekrana **Ekonomi ve takvim** sekmesinden de girebilirsin.
2. Su, enerji ve işçilik birim fiyatlarını, hazırlık bedelini, pompa debisini ve ekip sayısını kaynakla kaydet. Tarife, seçili gün aralığının tamamını kapsamalı. Sonraki fiyat değişikliği için yeni sürüm oluştur.
3. Kalan su, bütçe, pompa kodu ve çalışma saatlerini gir. Aynı fiziksel pompayı paylaşan parseller için aynı kodu kullan. **Ortak pompanın boş saatlerini bul** ile girilen aralıktaki gerçek rezervasyonları kontrol edebilirsin.
4. Mevcut takvimi, elle yazdığın alternatifi ve hesaplanan seçenekleri ortak koşullarda incele. Su ve bütçe sınırını, yağış ve ET₀ duyarlılığını, günlük su açığını ve maliyet farkını aç. İstersen bütçe kapısını yüksek fiyat koşulunda çalıştır.
5. Uygun seçeneği onayla. Güncel karar paketi, tarife, bölge ve çakışmalar onay anında yeniden denetlenir. Onaylı saatleri ICS olarak indirebilirsin. **Parselin sulama takvimi** bölge saatlerini birlikte gösterir.
6. İş yapıldığında sulama kaydını, bilinen enerji ve işçilik değerlerini ve gider belgelerini ekle. Aynı günün uygun sulama kaydını mevcut veriden seçebilir veya yeni kaynak oluşturabilirsin. Gerçekleşmeyen işlerin hazırlık masrafı ayrıca kaydedilebilir.
7. **Gider geçmişi** kaydedilen tutarları, açık plan taahhütlerini, faturaları ve beyanları dönem bazında gösterir. **Arşiv** altında önceki hesapları veya aynı fiziksel koşullardaki fiyat ve işletim farklarını yeniden aç.

## Hesap ve kabul denetimleri

- Bölge alanı, su başlangıcı, kök profili, sulama verimi ve meteoroloji saklanan karar ve su hesabından alınır. Ardışık hava günlerinden kesin kullanılabilir ufuk oluşur. Eksik günler tahminle doldurulmaz.
- Mevcut FAO‑56 hesaplayıcısı kullanılır. Her kurak, kayıtlı ve yağışlı koşul için günlük kütle dengesi 1e−6 mm toleransla denetlenir. Fiyat duyarlılığı ve hava duyarlılığı ayrı girdilerdir.
- Su litre, maliyet kuruş, elektrik Wh, çalışma süresi dakika cinsinden hesaplanır. Birim ücretler tam sayı oranları ve açık yuvarlama ile hesaplanır. Hazırlık bedeli ziyaret başına tutulur.
- Arama en fazla 1.500 takvimi değerlendirir. Operasyonel kısıtlara uymayan planlar iş takvimine alınamaz. Hesap sınırında kalan sonuçlar taranan seçeneklerle sınırlıdır.
- Pompa kodu aynı işletme içinde ortaktır. Aynı bölgeye aynı gün ikinci açık uygulama yazılamaz. Gerçek saat ve takvim çakışması sunucuda yeniden denetlenir. Önceki sınırın yetkili iptali pompanın açık saatlerini serbest bırakır.
- Planlanan tutarlar, kısmi gider kaydı ve tam maliyet kıyası ayrı gösterilir. Kaynağı değişen sulama kaydı güncel su kıyasından çekilir. Sonuç ve önceki sürümleri geçmişte kalır.
- Toplu masraf dosyası önce satır bazında önizlenir. Onay, kaynak dosyanın ve önizleme anındaki hesapların özetine bağlıdır. Dosya CSV başlığı `scheduled_date;category;amount_try;proof;reference`. Tarih takvim günüdür, para TL’dir. Desteklenen kategoriler `water`, `energy`, `labor`, `setup`, `other`. Kaynak türleri `invoice`, `meter`, `field_log`, `declared`.
- Model stres günü, hasat veya kâr verisi yerine geçmez. Bu adım maliyetleri ve su etkisini karşılaştırır. Gerçek üretim performansı bağımsız gözlemlerle doğrulanmalıdır.

## Dördüncü adımın veri sözleşmesi

Aşağıdaki yollar seçili işletme, parsel, bölge sınırı ve sezonla birlikte okunur. `SCOPE`, `boundary` ve `season` sorgu parametrelerini içerir.

| Yol ve dönüş | İçerik |
| --- | --- |
| `GET .../economics/plans/{plan}/profile-outcome?SCOPE` | `zone-economics-profile-outcome-v1`. Takvim, tarife, su kaydı, ölçülen hacim, maliyet ve varsa aynı gün kök profili. |
| `GET .../economics/profile-review?SCOPE&from=YYYY-MM-DD&through=YYYY-MM-DD` | `zone-profile-field-outcomes-v1`. Bölge ve sezon bazlı kapsam, elenen kayıt gerekçeleri ve kaynak sürümleri. |
| `GET .../economics/profile-trials?SCOPE&from=YYYY-MM-DD&through=YYYY-MM-DD` | `zone-crop-trial-material-v1`. Uyumlu geçerli su ve kök ölçümü bulunan günler, ölçülen ve hesaplanan açık, hata, kaynak özeti ve parsel-sezon bölme anahtarları. |

Ürün profili, fiziksel yöntem sürümünü, birimleri, sezon aralığını ve kanıt şartlarını birlikte taşır. Yeni ürün bu sözleşmeden ve bağımsız parsel-sezon ayrımından ilerler. Bir bölgenin ölçümleri başka üründe kalibrasyon veya yayın yetkisi oluşturmaz.

## Yerel çalıştırma

Mevcut yerel AgroMax süreci ve `AGROMAX_FIELD_LEARNING_ENABLED=true` ayarı kullanılır. `0029_learning_zone_economics` eklemeli migration’ı, tarife ve koşumları, takvim ve saatleri, gerçekleşen kayıtları ve denetim olaylarını kapsar. Mevcut `0028` yedekleri de okunabilir.

İki derleme için `npm run build` ve `npm run build:commercial` kullanılır. Tarayıcı kabul testi izole parsel verisiyle çalışır. Windows kontrolü paketli uygulamanın yerel test web sürecini kendi kabuğunda açar.

## Teslim kanıtı

- TypeScript denetimi ve iki üretim derlemesi geçti.
- 101 sunucu testi ve 163 ticari test geçti. Doğrulamalar arasında aynı pompanın farklı parsellerde çakışması, arşiv bölgesi iptali, kısmi maliyet, CSV önizleme/onay, yeniden hesap, yabancı işletme erişim reddi ve şifreli yedekten dönme var.
- Masaüstü ve 390 px mobilde Bölge Ekonomisi kabul akışı geçti. Bölge ikizi ve neden analizi regresyonlarıyla birlikte dokuz masaüstü, mobil ve Windows kabul kontrolü geçti.
- Üçüncü adımın başlangıcına göre 5.075 uygulama ve altyapı satırı, 960 test satırı eklendi. Eklenen toplam 6.035 satırın dışında 15 satır kaldırıldı.
- Uçtan uca kanıt izole test verisine dayanıyor. Gerçek işletme verisiyle bağımsız saha değerlendirmesi dördüncü adımın ürün doğrulaması için ayrıca gerekir.
