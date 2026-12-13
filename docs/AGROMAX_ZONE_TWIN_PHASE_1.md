# AgroMax · Bölge dijital ikizi

**Architect → Tarla Zekâsı → Bölge dijital ikizi** aynı parsel içindeki çalışma bölgelerini ayrı ayrı izler. Seçili sınırla kesişen uydu gözlemleri, bu sınırda kaydedilmiş saha ölçümleri, hesaplanan su durumu ve önceki değerlendirmeler burada açılır.

## Bir bölgeyi kurmak

1. Haritada en az üç köşe seç, EPSG:4326 GeoJSON yükle veya **Parsel içi değişim** bölümünden kayıtlı uydu bölgesini aktar. Bir alan başka etkin bölgeyle çakışırsa ya da parselin dışında kalırsa kayıt reddedilir.
2. Bölge için sezon aç. Ekim tarihi, sulama verimi, inceleme eşiği ve baz sıcaklık kayda girer. Su dengesi pilotu Trakya’da kayıtlı kışlık buğday parselleriyle sınırlıdır.
3. Bölge içinde ölçülmüş toprak kapasitesi, solma noktası ve kök derinliği kaydet. Tam kök derinliğini kapsayan bir gün sonu nem ölçümü ekle. Üç ila on iki ayrı noktanın aynı derinliklerdeki okumaları da eşit ağırlıklı başlangıç örneği olarak alınabilir. Bu örneğin ölçülen aralığı kaynak kaydında görünür.
4. Başlangıç ölçümünden sonraki her günün gerçekleşen meteorolojisini ve uygulanan sulamasını ekle. Sulama yapılmadığında gerçekleşen kayıt 0 mm olmalı. Hava, bölgedeki istasyondan veya sürümü açıkça bağlanmış parsel ya da bölgesel kaynaktan gelir. Seçilen meteoroloji kaynağının zaman ve mekân kapsamı korunur.
5. Yeni bir veri sürümü kaydedildiğinde günlük su dengesi aynı işlemde yeniden hesaplanır. Tamamlanmamış gün dışarıda kalır ve günlük arşiv kesimi UTC kullanır. Uyuşmayan ya da kaydı eksik olan gün, hesap serisini durdurur. Gerekirse daha sonraki geçerli bir kök ölçümünden yeni seri başlatılabilir.
6. Seçili yayın günüyle eşleşen 1, 3 ve 7 günlük meteoroloji arşivi varsa ilgili tahmin açılır. Tahminde ek sulama 0 mm varsayılır. Gerçekleşen sulama bu varsayımla uyuştuğunda ve uygun yeni ölçüm geldiğinde tahmin hatası hesaplanır. ET₀ duyarlılık bandı ayrı görünür.

## Kabul ve sınırlar

| İşlev | Beklenen sonuç |
|---|---|
| Haritada bölgeler | Aynı parselde iki ayrı bölge seçilir. Biri tam veriyle hesaplanırken diğerinde eksik sulama günü görünür. |
| Eksik kayıttan yeni hesaba | Sulama yapılmadığı doğrulanınca 0 mm kaydedilir ve bölge yeniden hesaplanır. |
| Geçmiş karar ve alan | Yeni hesap önceki sonucu değiştirmez. Eski geometri ve kaynaklar arşivde seçilir. Hesap sabit girdilerle tekrar doğrulanır. |
| Uydu verisi | Seçili bölgedeki geçerli ortak pikseller ve raster çözünürlüğü görünür. Kapsam yetersizse NDVI gerileme işareti yayımlanmaz. |
| Kaynak düzeltmesi | Yeni sürüm önceki kaydın günlerini korur. Gerekçe ve izin kaydedilir. Arşiv kaydı önceki sonucu yeniden üretir. |
| Sınır geçişi | Saha noktası yeni bölgenin içinde kalıyorsa kullanıcı aktarım yapabilir. Bölge şekli değiştiğinde önceki uygulama alanının sulama kaydı kendi arşivinde kalır. |
| Erişim | Bölge, sınır, sezon, kayıt ve sonuç aynı işletme ve parsele bağlıdır. |

Tek koordinattaki kök profili, hesapta seçili bölgenin başlangıç varsayımı olarak kullanılır. Çok noktalı örnek ortalaması, girilen noktaları özetler. Matematiksel su bütçesinin kapanması ve doğru veri sürümlerinin kullanılması yazılım doğrulamasıdır. Modelin bağımsız gerçek tarlalardaki isabeti ayrı izlenir.

## Kod ölçümü ve yerel doğrulama

Aşama başlangıcındaki çalışma kopyasına göre uygulama ve altyapıya 5.012 satır, otomatik sınamalara 576 satır eklendi. Uygulama, SQL ve test dosyalarındaki 27 eski satır çıkarıldı. Belgeler, bağımlılıklar ve derleme çıktıları sayılmadı.

`npm test` 101, `npm run test:commercial` 136 başarılı test bildirdi. Sunucu tip kontrolü ve iki yerel üretim derlemesi tamamlandı. Testler, iki bağımsız bölge arasındaki su hesabını, günlük eksik kaydı, çok noktalı nem kabulünü, veri düzeltmesini, sınır geçişini, işletme ayrımını ve şifreli yedekten dönüşü kapsar.

Masaüstü, mobil ve yerel Windows kabuğunda toplam 17 uçtan uca sınama geçti. Tarayıcı sınamalarında uyuşmayan sulama kaydını gösteren senaryo ve gerçekleşen sulamayla tahminin eşleştiği senaryo ayrı test veri tabanları kullanır. İlk senaryo `AGROMAX_LEARNING_EVIDENCE_BROWSER=true` ile, eşleşme senaryosu bu değer kapalıyken çalışır.

## İkinci aşamanın veri sözleşmesi

Sürümlü kanıt API’si bir sınır ve koşumun uydu gözlemlerini, su hesabını, meteoroloji kapsamını, sulama kayıtlarını, saha ölçümlerini ve veri boşluklarını ortak kimliklerle sunar.

- `GET /api/v1/fields/{field}/learning/zone-twins/{zone}/evidence?boundary={boundary}&season={season}&assessment={assessment}`
- `version: zone-evidence-manifest-v1` her bulgunun tarih aralığını, mekânsal kapsamını, birimlerini, kaynak kimliklerini ve yorum sınırlarını içerir.
- Kanıt kesiminden sonra kaydedilen veya kaynağı eksik bulgular reddedilir. Bulut ve yetersiz piksel kapsamı ayrı görünür. Süreklilik ve neden analizi, bu kanıtı ileride kendi kurallarıyla kullanabilir.
- Sonuç ve günlük bütçe çıktısı kendi SHA‑256 özetiyle saklanır. `/assessments/{id}/replay` aynı girdiyle kayıtlı sonucun yeniden üretildiğini denetler.

Yerel PostgreSQL migration sırası `0027_learning_zone_twins` sürümünü içerir. Şifrelenmiş yedek yeni bölge tablolarını kapsar. Pilot mevcut Tarla Zekâsı özelliği üzerinden açılır.
