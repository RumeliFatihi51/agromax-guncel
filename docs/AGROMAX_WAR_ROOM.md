# 6.1 · 4D Zaman Makinesi

Çalışma Alanları → 4D Zaman Makinesi / War-Room veya Dijital İkiz → 4D Zaman Makinesi.

## Kullanım

Parselin son 4.6 çalışması açılır. Uygun 3.3 su serisi ikinci tercihtir. Kaynak yoksa referans buğday hazırlanır. Sezon değiştir ile bağımsız 300 günlük referans buğday sezonu oluşturulabilir. Koşunun kapsadığı tarihlerde bir gün seçilir. Değişiklik o günün başında uygulanır. İlk gün mm alanı boşsa plan korunur, sıfır girilirse yalnızca o günkü sulama kaldırılır. Şok gün sayısı sıcaklık ve yağış değişikliği için geçerlidir.

Arşiv aynı işletme, parsel ve sınır sürümünün son 50 dalını gösterir. Sınır değişince eski dal güncel ekran ve reçete aktarımından çıkar. Reçete düğmesi plan formunu ilk günün sulamasıyla doldurur. Geçmiş tarih yerine en erken bugün seçilir. Kullanıcının kontrolü ve normal 2A onayları gereklidir. Filiz'e varsayımlar ve sonuç farkları soru olarak aktarılır.

## Kaynaklar ve sınırlar

- Girdiler son kayıtların bugünkü görünümünü kullanır. Geriye dönük inceleme, o gün operatörün bildiği bilgilerle yapılmış bağımsız tahmin sınaması sayılmaz. Her iki koşuda aynı dışsal hava ve uygulama dizisi kullanılır. Sonraki uydu ve küp bulguları dala kanıt olarak yazılmaz.
- İzinli ölçüm serisinde son sürüm gün bazında önceliklidir. Tamamlanmış 2A hacmi aynı gündeki sulama serisinin yerine geçer. Hacim tüm alana yayılmış eşdeğer mm olarak hesaplanır. 4.5 parsel gözlemleri günlük güven filtresinden geçer. Görüntü olayı tek başına kullanılabilir NDVI anlamına gelmez.
- 4.1 yüzeyi ve drenaj eğiminden hücre bazlı günlük FAO-56 hesabı yapılır. Saatlik yatay akış çözümü kullanılmaz. Eğim yüzdesi başına etkin yağışın %0,8'i en fazla %35'e kadar azaltılır. 4.6 dengeli profil veya mevcut ilk profil parsel ölçeğinde büyüme ve stres hesabını sağlar. Olgunlaşmadan sonra su bütçesi devam eder.
- Eşleşen 4.4 tahminleri yoksa minimum sıcaklık, günlük ortalamadan 5 °C düşülerek yükseklik ve çukur derinliğiyle düzeltilir. Sıcaklık değişiminde ET₀ duyarlılığı derece başına %3,5 kabul edilir. Don zararı ve bu katsayılar araştırma varsayımıdır. Saha doğrulaması gerekir.
- Uygun 3.3 arşivi için 2C maliyet hesabı ve orta ürün fiyatı kullanılır. Diğer durumlarda ekranda belirtilen birim varsayımları uygulanır. Verim ve kâr olgunluk yoksa boş kalır.
- POST /api/v1/fields/{field}/war-room yalnızca field_learning.season_branches tablosuna yazar. Kaynak özeti, değişiklik ve yeniden hesaplanan sonuç SHA-256 ile denetlenir. GET aynı adrese dal kimliği eklenerek tekrar oynatılır. Migration 0073 ve işletme kapsamlı RLS kullanılır.

