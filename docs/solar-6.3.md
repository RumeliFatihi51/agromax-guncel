# 6.3 Güneş–Su–Tarife

Çalışma Alanları → Güneş–Su–Tarife Optimizasyonu veya Dijital İkiz → Güneş–Su–Tarife.

## Planın kapsamı

Başlangıç işletme gününün ertesi gece yarısıdır. Alan ve sınır sürümü işletmeye ait 2A verisinden okunur. Pompa ve toprak değerleri, fiyatlar ve ET₀ kullanıcı senaryosudur. Canlı sayaç, hava tahmini veya tarife bağlantısı yoktur. Üretim eğrisi örnektir. GES üretiminin tamamının pompaya ayrılabildiği varsayılır. Öz tüketim fırsat maliyeti, motor kalkışları, açma kapama sınırları, elektrik talep bedeli ve vergiler dahil değildir.

Kullanılabilir su (mm) = 1000 × kök derinliği (m) × (tarla kapasitesi − solma noktası). İzinli açık bu kapasitenin seçilen kısmıdır. Saat sonunda açık önceki açık + ET₀ × Kc / 24 − etkin yağış − net sulamadır. Saatlik brüt su ve yağış, sızma limitini geçemez. Model parsel ortalamasıdır. 4D hücreler arası yüzey taşınımı ve alt saatlik taşma çözülmez.

İki plan başlangıçtan fazla açık bırakmayan aynı en düşük tam pompa saati sayısını hedefler. Standart plan tercih edilen saatten ileri günlük saat uzaklıklarının toplamını, alternatif ise şebeke faturasını en aza indirir. Böylece standart geçmiş faturayı temsil etmez. Her saat sonunda kuyu/havuz kapasitesine kadar besleme alınır, rezerv kontrolü beslemeden öncedir. Birikimli çalışma saati aynıysa daha pahalı ve daha az rezervli yollar elenir. Çözüm yoksa kısıtlar gevşetilmez. Kesirli saatle yapılabilecek bazı işler tam saatle yapılamayabilir.

## Aktarım

İki aktarım düğmesi de 2A taslağı kaydeder. Sunucu alan ve yetkiyi tekrar okur, planı yeniden hesaplar. Gün/saat dizisi başlangıçtan itibaren sıfır tabanlı saat kaymalarıdır. 2A oranı bütün ufkun toplam brüt mm miktarıdır. Uygulama öncesi su dengesi dayanağı, yetkili onayı ve fiziksel saha kontrolü gerekir. Donanım sürülmez. 2C önizlemesi standart ile optimize gider arasındaki farkı gösterir. Gerçekleşen MRV kaydı ayrı tutulur.

0075_solar_schedule, mevcut işletme kapsamlı uygulama kayıtları için kısmi indekstir. Ayrı bir erişim yolu açmaz.
