# AgroMax OS · Öğrenen Tarla Zekâsı

[Su dengesi pilotu ve kabul kanıtı](AGROMAX_OS_WATER_PILOT.md), Tarla Zekâsı’nı Terra Brain’e ve bağımsız su modeli sınamasına bağlar.

İlk çalışır sürüm **Architect → Tarla Zekâsı** içindeki değerlendirme alanıdır. Kesim zamanı, yöntem, güncel geometri, kullanılan gözlemler ve sonuç her çalıştırmada saklanır. Aynı içerik tek değerlendirme üretir. Eski karar, model girdisi ve sonucu sonradan açılabilir.

## Kurulum

1. Ticari veritabanına `0014_learning_trials` dahil eklemeli migration'ları uygulayın.
2. API ve işçi ortamına `AGROMAX_FIELD_LEARNING_ENABLED=true` ekleyin. Web ve ticari derlemeler aynı uç noktayı kullanır.
3. Otomatik değerlendirme için mevcut Terra Brain işçisini ve yapılandırılmış işletme kapsamını kullanın. İşçi en son kontrolü en eski olan parsellerden başlar. Aynı parsel beş dakikadan önce tekrar alınmaz. Çok sayıda parselde gecikme işçi kapasitesine bağlıdır. Ekrandaki **Yeniden değerlendir** yetkili kullanıcı için isteğe bağlı doğrudan çalıştırmadır.

Yazma, etkin işletme kapsamı ve parsel sürümüyle sunucuda doğrulanır. Düşük kapsama, uyumsuz hesaplama yöntemi veya eski parsel sınırı değerlendirmeye alınmaz. Metot ilk olarak NDVI ve NDMI kullanır. Havadan gelen bölgesel NASA POWER yağışı, uygulanmış sulama ve aynı sınırdaki sensör ölçümleri kanıtlara eklenir. Önceki sezon kıyası aynı ürün ve benzer ekim yaşı için iki ayrı kayıtlı geçmiş sezon gerektirir.

İndeks eğilimi Theil–Sen eğimiyle değerlendirilir. Üç ve yedi günlük deneysel indeks uzatımı, veri sırasını koruyan geçmiş denemelerde sabit değer referansından yeterince iyi olduğunda görünür. Bu sınama tek parsel geçmişine dayanır. Gerçek saha riski olasılığı, sulama talimatı veya sahada doğrulanmış model onayı yayımlanmaz.

Saha geri bildirimi hangi kararın ne zaman ve nasıl gözlemlendiğine bağlanır. Aynı kullanıcı aynı uydu gözlemi için sayımı çoğaltamaz. Yeni değerlendirme gözlem sonucunu gösterir ve önceki çalışmayı korur. Gözlem süresi değerlendirmeden itibaren 14 gündür. İnceleme önerisi olmayan kayıtlar da saha sonucuna bağlanabilir. Deneyin hedefi, sahada bildirilen gözle görülür bitki örtüsü gerilemesidir.

## Doğrulama kapsamı

İzole testler filtreleme ve geçmiş tahmin kuralını, işçi çalıştırımını, işletmeler arasında erişimi, aynı verinin aynı çalıştırıma dönmesini, geri bildirim ve eski sınır akışını kapsar. Özel veritabanı yedeği yeni tabloları içerir. 0009–0013 yedekleri geri yüklenebilir. Uygulama ve işçi yayınlanmadan önce veritabanı yetkileri ve canlı veriyle kabul çalıştırılmalıdır.

Sonraki geliştirme kapsamı bölge ölçümlerinden öğrenme, gerçek sahada ileriye dönük su modeli doğrulaması, model kayması ve denetimli model yayınıdır.


## Model deneyleri

- İşçi her yapılandırılmış işletmede 30 dakikalık kalıcı deneme aralığı uygular. Aynı kaynak dizisi tek deney kaydı üretir. Eğitim ve bağımsız değerlendirme örnekleri, saha sonucu kimlikleri ve aday katsayıları sürümlü olarak saklanır.
- Tartışmalı, sentetik, tarih uyumsuz veya birden çok sezonla eşleşen kayıtlar eğitim dışında tutulur. Aynı uydu gözlemine ait saha sonuçları tek olaya birleştirilir. Birden çok parsel kimliği altında bulunan aynı geometri deneyden çıkarılır. Coğrafi blok ve 2 km tampon uygulanır. Eski kayıtta sınır, aynı geometri özeti korunmuşsa geri bağlanabilir.
- Eğitim son iki sezondan eski kayıtlarda gerçekleşir. Bağımsız sınama, eğitime ayrılmayan parsellerin son iki sezonunu kullanır. Sınama başladıktan sonra ulaşan eski sezon etiketleri eğitim girdisine girmez. Aday lojistik model sınıfları ve parsel-sezonları ağırlıklandırır.
- İncelemeye çıkmak için en az 50 eğitim ve 50 sınama olayı, her iki kümede en az altı farklı parsel ve iki sezon, sınamada en az 10 parsel-sezon ve her sınıftan yeterli örnek gerekir. Aday dengeli hatayı en az 3 puan azaltmalı, yanlış alarm ve kaçırılan vaka sayısını artırmamalı, parsel düzeyindeki yeniden örnekleme aralığında iyileşmeyi korumalıdır.
- Yönetici **Tarla Zekâsı → Model deneyleri ve doğrulama** bölümünden eğitim kapsamını ve karşılaştırmayı görür. Eşiği geçen aday yalnızca uygun ürünlerde, eğitime ayrılmamış parsel grubunda ve sınamadan yeni uydu gözlemlerinde ayrı değerlendirme verir. Aktif uyarılar mevcut kuralla çalışır. Saha doğrulamaları kullanıcı beyanıdır. Bağımsız ziyaret planı, kesinlik ve erken uyarı süresi için gerçek olay başlangıcı kayıtları ve saha uzmanı kabulü gereklidir.


## Parsel içi değişim ve saha karşılaştırması

- Aynı sınır ve Sentinel‑2 yönteminden en az üç ayrı, uygun gözlem gerekir. Kayıtlı analizlerden seçilen günler, sahne veya zaman aralığı ve yöntem sabitlenir. Görüntüler ortak koordinat ağı, çözünürlük, birim ve sağlayıcı üzerinden karşılaştırılır. Üç maskenin ortak geçerli alanı en az %65 ve 24 piksel olmalıdır.
- Aday bölgeler, son görüntüdeki NDVI değeri iki eski görüntüye göre düşen ve tarlanın ortak değişim seviyesinden ayrışan bitişik piksellerden oluşur. En az üç bitişik piksel gerekir. Yaygın değişimin ortak alan içindeki oranı ayrı gösterilir. En belirgin sekiz bölgede, en düşük piksel ile yakın ve başlangıç NDVI değeri benzer bir referans nokta seçilir. Koşulları karşılayan referans yoksa bu açıkça görünür.
- Raster işlemi PostgreSQL kuyruğunda çalışır. Sınır değişikliği, geçerli olmayan işçi denemesi veya yetersiz grid hesaplamanın yayımlanmasını engeller. Geçici sağlayıcı hatalarında artan beklemeyle en fazla üç deneme yapılır. Standart değerlendirme ve eğitim işleri raster indirilirken ayrı döngüde devam eder.
- **Parsel içi değişim** altında bölgeyi seçip iki noktada aynı yöntemle örtü veya hacimsel nem ölçümü kaydedilebilir. Nem için ortak ölçüm derinliği gerekir. İki noktanın koordinatlarını sunucu saklar. Değerler ve işaretli pikseller bölge düzeyinde saha doğrulaması içindir. Bu ölçümlerin aday modelin hedef değişkenine katılabilmesi için ayrı bir bölgesel doğrulama protokolü gerekir.


## Bölge kanıtı ve karar sürümleri

- İlk raster sonucu kanıt sürümünü oluşturur. Ardından yeni bir eşli ölçüm veya kapsamı uygun bir su dengesi koşumu gelirse yöntem ve girdiler yeniden değerlendirilir. Aynı içerik ikinci kez yayımlanmaz. Sürüm, kaynak kimlikleri, değişen hipotezler ve sonraki saha kontrolü saklanır.
- İlk tutarlılık penceresi uydu gününden itibaren 7 gündür. Aynı günün tekrar ölçümleri tek ziyaret sayılır. Hedef–referans ölçümleri aynı yöntem ve derinlikte gruplanır. Farklı derinliklerde yön değişimi, profil farkı olarak gösterilir. Sabit 5 yüzde puan nem ve 12 yüzde puan örtü eşikleri pilot araştırma sezgisidir. Cihaz belirsizliğinin veya agronomik kabul eşiklerinin yerine geçmez.
- Su dengesi bağlamı aynı işletme, parsel, geometri ve ekim tarihine ait başarılı FAO‑56 koşumundan seçilir. Temel plan ölçülmüş sulama kayıtlarından gelmeli ve son 5–7 günde kayıtlı sıfırlar da dahil her gün açıkça bulunmalıdır. Günlük su açığı ve stres günü parsel geneli pilot model bağlamı olarak gösterilir. Bölge nem ölçümü kendi derinliğinde değerlendirilir. [FAO‑56 kök bölgesi su dengesi](https://www.fao.org/4/x0490e/x0490e0e.htm)
- **Bölge → Kanıtlar ve karar değişiklikleri** görünümü güncel durumu, kaynak koşumunu, önceki sürümleri ve sıradaki saha kontrolünü gösterir. Kapsam dışında kalan eski ölçümler saha arşivinde görünür, güncel bölge gerekçesine katılmaz.


## İleriye dönük model sınaması

- İşletme yöneticisi, geçmiş sınamayı geçen bir aday için izleme açabilir. Her işletmede bir aday etkindir. İzleme yeni bir model eğitilse bile başlangıçta belirlenen sürümü kullanır. Bu işlem aktif uyarı kuralını değiştirmez.
- Uygun yeni uydu kaydında mevcut kural ve aday kararı saha ziyaretinden önce aynı geometri ve olay altında saklanır. Önceden raporlanan olaylar alınmaz. Her parselin 14 günlük bloğunda en fazla bir saha kontrolü seçilir. Seçim, parsel ve tarih bloğuyla yapılır. Aday veya kuralın verdiği karar seçim girdisi değildir. Saha formu adayın kararını göstermez.
- Gözlem ilk günün ardından gelen 14 gün içinde yapılır. Kayıt için üç ek gün vardır. Rapor sadece bu pencere tamamlandığında vakayı değerlendirir. Eksik, sonuçsuz, geç veya birbirine zıt gözlemler ayrı görünür. Çelişkili raporlar başarı sayısına girmez. Tam, çift olarak değerlendirilen vakalarda yanlış alarm, kaçırılan olay ve dengeli hata aynı etiketle hesaplanır.
- İnceleme için en az 50 geçerli vaka, altı parsel, iki sezon, 10 parsel-sezon ve her sınıftan en az 12 vaka gerekir. En az %70 genel geri dönüş ve uyarı verilen/verilmeyen denetimlerde asgari ve dengeli katılım aranır. Adayın hata ölçümü ve bağımsız saha kapsamı uzman incelemesinden önce rapora yazılır. Referans yönteme göre eşik geçmek, canlı model yetkisi vermez.
- Saha kontrolünün dayanağı **gözle görülür örtü gerilemesi** olarak kaydedilir. Etiketler olayın kesin başlangıç zamanını içermez ve bu nedenle erken uyarı süresi hesaplanmaz. Gün sonu UTC kesimiyle tarihli yeniden değerlendirme uç noktası `GET /api/v1/field-learning/trials/:id?asOf=YYYY-MM-DD` biçiminde açılır. İzlemeyi durdurma yeni kontrol çıkarılmasını engeller. Önceden açılan pencereler doğal sürelerinde kapanır.
