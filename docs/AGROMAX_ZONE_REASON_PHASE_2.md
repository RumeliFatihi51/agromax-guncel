# AgroMax · Bölge neden analizi ve saha kontrolü

İkinci geliştirme adımı, Trakya kışlık buğdayındaki bölge dijital ikizini saha incelemesine bağlar. Mevcut su dengesi, uydu arşivi ve sınır sürümleri ortak girdidir.

## Kullanım

Çalışma ortamı için mevcut `AGROMAX_FIELD_LEARNING_ENABLED=true` ayarını kullan. Bölge geçmişini saklayan veritabanında `0028_learning_zone_reasoning` migration’ı uygulanmış olmalı.

1. **Architect → Tarla Zekâsı → Bölge dijital ikizi** altında kayıtlı, sezonu ve bir su hesabı olan bir bölgeyi aç.
2. **Neden analizi** sekmesinden ilk incelemeyi oluştur. **Parselin saha kontrol sırası** paneli diğer bölgelerdeki açık kontrolleri, veri gereksinimlerini ve çelişkileri gösterir.
3. **Bulgular** görünümünde beş açıklamadan birini seç. Destekleyen, zayıflatan ve eksik veriyi incele. Tarihli su geçmişinde brüt sulamayı, etkin yağışı, model drenajını ve eşleşen kök ölçümlerini aç.
4. **Ölçüm sırası** görünümünde yöntem, harita noktası ve öncelik gerekçesini oku. Kontrolü aç, saha sonucunu kaydet veya gerekçeyle kapat. Bir sonuç kaydedildiğinde yeni inceleme sürümü yazılır.
5. **Sürümler** görünümünde sonucu yeniden hesaplat, önceki sürümle karşılaştır ve JSON çıktısını indir. **Karar paketi** üzerinden saha adımını veya kanıt şartları sağlanmışsa sulama planı karşılaştırmasını kaydet.

## Kanıt ve karar kuralları

- Kök açığı, ıslak profil ve su birikimi, büyüme evresi, görüntü kalitesi ve bölge içi örtü farkı ayrı açıklamalardır. Yerel gözlem, su modeli ve uydu işareti farklı kanıt türleridir. Aynı tarih ve yöntemle tekrarlanan kayıtlar bağımsızlık sayısını artırmaz.
- Tarihli inceleme yalnızca kayıt kesiminde mevcut olan bulguları içerir. Sonradan gelen görüntü, saha kaydı ya da su hesabı yeni bir sürüm oluşturur. Özgün kayıt yeniden hesaplanabilir.
- En az üç ortak geçerli hücre ve %70 kapsam koşulu aranır. Karşılaştırma noktası, aynı bölge ve görüntüde bilinen değişim işaretinden ayrı bir hücreden seçilir. Eksik bölge envanterinde karşılaştırma noktası önerilmez. Bir görüntü işareti bulunmazsa sınır içindeki örnek başlangıcı gösterilir.
- Altı kontrol, açık sorulara katkı ve saha çabasına göre sıralanır. Kanıt duyarlılığı görünümü, tek bir kanıt grubu çıkarıldığında durum veya ilk ölçüm değişiyor mu gösterir. Sıra puanları olasılık veya verim tahmini anlamına gelmez.
- Son tam su hesabı ve bağımsız saha gözlemi birlikte su açığını desteklediğinde plan karşılaştırması açılabilir. Karşıt yüzey suyu, toprak veya günlük girdi işaretleri bu geçişi durdurur.
- Mevcut işçi, ilk incelemesi oluşturulmuş etkin bölgeleri parsel taraması sırasında gözden geçirir. Tarama başına iki bölge ve bölge başına on dakikalık yeniden kontrol aralığı vardır. Başarısız bölge işlemleri geri alınır ve denetim durumu kaydedilir. Kaynaklar aynıysa yeni sonuç üretilmez.

## Üçüncü adımın sözleşmesi

`0028_learning_zone_reasoning` migration’ı sonuç, kontrol, karar paketi ve otomatik denetim tablolarını ekler. Kayıtlar işletme, parsel, bölge, sınır ve sezonla sınırlıdır. Sürümlü paket `zone-decision-handoff-v1`. Planlama verisinin sürümü `zone-scenario-context-v1`.

`GET /api/v1/fields/{field}/learning/zone-twins/{zone}/reasoning/handoffs/{id}/planning-input?boundary={boundary}&season={season}` etkin paketi tekrar doğrular. Sınır değişikliği, eski sonuç, eksik model girdisi ve başka işletme kapsamı kabul edilmez. API aynı sınır alanını, mm → m³ katsayısını, en son su durumunu, kök derinliğini, yürütülmüş uygulamaları, destekleyen kaynak özetlerini ve mevcut hava tahmin ufuklarını döndürür.

Finansal senaryo, gerçek fiyat ve saha uygulama takvimi üçüncü adımın girdileridir. Gerekli varsayımlar kalan su, birim su bedeli, enerji ve işçilik maliyet tabanı ile uygulanabilir günlerdir. Önceki sulama kayıtları planlanan işlemlerden ayrı tutulur.

## Yerel doğrulama

- İki üretim derlemesi, TypeScript denetimi, 101 sunucu testi ve 141 ticari test geçti.
- Masaüstü ve 390 px mobil tarayıcıda bölge seçimi, saha kaydı, sürüm karşılaştırması, yeniden hesaplama ve karar paketi indirimi geçti. Mevcut bölge ikizi senaryoları ve Windows WebEngine içindeki neden analizi de kontrol edildi.
- İzole veritabanında kayıtların yeniden üretimi, çift istek, otomatik denetim, yabancı işletme erişim reddi ve şifreli yedekten dönüş sınandı.
- Başlangıç çalışma kopyasına göre 4.066 uygulama ve altyapı satırı ile 395 test satırı eklendi. Rakamlar eklenen satırları gösterir.
- Pilotun bilimsel saha başarısı henüz bağımsız gerçek parsellerde ölçülmedi. Bu teslim yazılım davranışının yerel test kanıtını içerir.
