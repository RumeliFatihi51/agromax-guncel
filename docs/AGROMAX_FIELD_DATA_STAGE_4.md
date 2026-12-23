# AgroMax · Kademe 4 eksik veri toleransı

15 Aralık 2026. İlk kabul akışı Filiz’de seçili parselin sulama verilerinin değerlendirilmesidir.

## Çiftçinin gördüğü akış

- Filiz, ölçümleri, hesapları, saha beyanlarını ve tahminleri kaynağı ve tarihiyle gösterir. Toprak profili, noktasal nem, tam kök profili, günlük hava, sulama, ürün ve ekim ile güncel tahmin için veri durumunu gösterir.
- Tek bir probdan gelen nem kendi ölçüm noktası için geçerlidir. Güncel bir nokta kaydı geldiğinde Filiz kök bölgesi hesabını tamamlayacak ölçüme yönlendirir. Geçerli toprak bilgileri ve bugüne ait kesintisiz nem profili birleştiğinde kök bölgesi su açığı hesaplanır.
- Günlük sulama kaydı eksikse var olan hava girdilerinden potansiyel su tüketimi ve etkin yağış ayrı ayrı görünür. Sıfır sulama kaydı korunur. Çelişkili günler değerlendirmeden çıkarılır. Erişilebilir NASA POWER bölgesel yağışı bağlam sağlar. Gelecek günün arşivlenmiş sağlayıcı tahmini ve önceki su dengesi kendi tarihleriyle gösterilir.
- Filiz en gerekli sonraki ölçümü önerir. Açık ekran her 12 saniyede tekrar okur. Adım değiştiğinde önceki öneri görünür. Sulama dozu için tam model ve uygun veri gereklidir. Belirsizlik aralığı ancak mevcut modelin doğrulaması kapsamındaysa kullanılabilir.

## Teknik kapsam

`GET /api/v1/fields/:id/data-guidance` işletme ve parsel yetkisiyle okunan, önbelleğe alınmayan bir değerlendirme döndürür. Terra Brain kaynakları etkin sürüm ve geometriyle alınır. Sensörün sınırı kayıt anında sabitlenir. Eski anahtarların alışılmış kayıt akışı sürer. Kademe 4 değerlendirmesinde kullanılmaları için güncel parsel sınırıyla yeniden cihaz kaydı yapılır. Noktasal nem için 24 saatlik güncellik, tamamlanmış günlük hava ve sulama için üç günlük inceleme penceresi kullanılır. Filiz’in dil modeli, ilgili sorularda aynı kanıtı alır. Saha değerlendirme kartı dil modeli kapalıyken de çalışır.

## Doğrulama

- Tarayıcı deneyi `AGROMAX_GUIDANCE_TEST_ORIGIN` değişkeniyle izole loopback EXE üzerinde `node scripts/check-field-guidance.mjs` kullanır. Ayrı deneme oturumları açar ve üretilen test parseline ölçüm yazar.
- Son Windows paketinde 1440 ve 390 pikselde geçti. Kontroller sensör girdisiyle sayfa yenilemeden değişen öneri, eski ölçüm, eksik ve çelişkili profil, tam profilden 60 mm su açığı, kısmi hava, kayıtlı sıfır sulama, çelişkili saha defteri, değişen sınır ve işletme izolasyonunu kapsadı. Tip kontrolü ve ilgili 13 otomatik test de geçti.
- Üretim sağlayıcıları ve fiziksel cihaz kabulü Kademe 3 kaydında açık. İlk uygulama sulama ve yakın saha kayıtlarını kapsar. Gübreleme, hastalık teşhisi ve verim tahmini için ayrı bilimsel değerlendirme gerekir. [Kademe 3 kabul kaydı](AGROMAX_FIELD_DATA_STAGE_3.md)
