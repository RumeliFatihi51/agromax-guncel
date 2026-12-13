# AgroMax · Öğrenen Tarla Zekâsı

Yerel teslim, **Architect → Tarla Zekâsı** içindeki Trakya kışlık buğdayı araştırma pilotunu genişletir. Bir parselde bugünkü karar ve kaynaklar incelenebilir, iki sulama planı karşılaştırılabilir, yeni saha ölçümü kaydedilebilir ve arşivdeki tahminle eşleştirilebilir. İşletme yöneticisi model adaylarını gölge modunda izleyebilir.

## Kabul tablosu

| Kapı | Yerel teslim | Doğrulama |
|---|---|---|
| 1. Tarihli tarla durumu | Geometri, sezon, erişim zamanı ve kaynak sürümüyle karar arşivi. Eski sınır ve karar için ayrı veri hazırlığı görünümü. | Sonradan kaydedilen veri, değişen geometri ve düzeltme sürümü testleri. Aynı girdilerden karar tekrarı. |
| 2. Su dengesi ve gelecek günler | FAO‑56, kayıtlı ve alternatif takvim, 1/3/7 gün, bütçe ve su limitiyle takvim arama. Yağış, ET₀, başlangıç nemi ve sulama varsayımı ayrı incelenir. | Yayımlanmış ve bağımsız su bütçesi örnekleri. Eksik gün, sıfır sulama, alternatif takvim, aralık ve sabit girdiden tekrar testleri. |
| 3. Bağımsız model sınaması | Sabit durum referansı, fiziksel sonuç, ET₀ adayı ve koşula bağlı hata düzeltmesi. Eğitim, ayar, aralık ve son test alt kümeleri. | Tarih ve coğrafi tampon denetimi, aynı gözlemle hata karşılaştırması, hariç vakalar, alternatif aday ve hata dağılımı testleri. |
| 4. Çiftçinin karar akışı | Saha önceliği, ölçümü isteme nedeni, kapsamı sınırlı tahmin, kaynak farkı ve eski kararla karşılaştırma. | Masaüstü ve mobilde karar, takvim, kayıtlı kaynak, rapor ve ölçüm akışları. Windows Qt WebEngine kabuğunda yerel pilot. |
| 5. Kalıcı işlem ve yeniden üretim | Kuyruk olayları ve tekrar önleme, kaynak paketleri, ayrılmış kaynak sürümleri ve yedekten dönüş. | Aynı isteğin tekrarları, iki işçi, işçi kesintisi, kiracı ayrımı, yedek geri yükleme ve rapor tekrarı. |
| 6. Parsel içi ve bölgesel öğrenme | NDVI ve NDMI örtüşmesi, önceki sahneden devam eden veya ayrılan bölge ve bağımsız kontrol noktası. Öncelik harita ve saha işiyle bağlantılı. | Ortak geçerli gözlem alanı ve maske, ayrılma/birleşme, komşuluk, bağımsız denetim, bulut boşluğu ve ilgili tarayıcı akışları. |
| 7. Saha verisi kabulü ve ileriye dönük sınama altyapısı | Alan paylı prob verisi, derinlik ve kalibrasyon kontrolü, eşlenik saha sayımı, ayrı inceleyen kullanıcı, sürümlü düzeltme ve dondurulmuş gözlem penceresi. | CSV, tarih, izin, coğrafi kapsam, karşılaştırma grubu, zaman sızıntısı, çakışan sürüm ve tek yayın testleri. |
| 8. Sürümlü model yönetimi | Aday dondurma, gölge izleme, duraklatma, önceki sürüme dönme ve kaynak grubuna göre performans izleme. | Sürüm özeti, seçim gerekçesi, işletme izolasyonu, veri yeterliliği, kayma ve geri alma testleri. |
| 9. Bağımsız gerçek saha sonucu | İleriye dönük gözlem alımı ve ölçüm eşlemesi hazır. | Pilot dışı gerçek ve izinli parsellerde, birden fazla sezonda gözlem birikimi ve uzman değerlendirmesi bekleniyor. |
| 10. Ürün ve bölge genellemesi | Çalışma kapsamı Trakya kışlık buğdayı. | Ürün ve bölge bazında bağımsız kalibrasyon ve doğrulama gerekiyor. |

Sekiz kapının kabulü yazılım işlevlerini ve kontrollü doğrulamayı kapsar. Test parsellerinden alınan sonuçlar gerçek tarla performansı olarak yayımlanamaz. Bir adayın sahada hangi sonuçları verdiği, gerçek gözlemler kaydedildikten sonra aynı değerlendirme altyapısında ölçülür.

## Kod ölçümü

Bu devam çalışmasının başlangıcındaki yerel dosyalar esas alındı. Kaynak kodu, stil, SQL migration ve test dosyalarında **10.024 satır eklendi, 234 satır kaldırıldı**. Eklemelerin 7.982 satırı uygulama ve altyapı, 2.042 satırı test ve test verisi hazırlığıdır. Üretilen derlemeler, bağımlılıklar, belgeler ve önceki çalışmadan devralınan satırlar ölçüme dahil edilmedi.

## Yerel doğrulama

- `npm run typecheck`, `npm run build` ve `npm run build:commercial` geçti.
- `npm test` 101, `npm run test:commercial` 122 başarılı test bildirdi.
- Masaüstü, 390 px mobil ve yerel Windows WebEngine üzerinde 13 uçtan uca sınama geçti. Windows senaryosu mobil projede kapsam dışı bırakıldı.
- Test kayıtları yerel `data/learning-80-final-*.log`, `data/learning-80-browser-*.log` ve `data/learning-80-build*.log` dosyalarında bulunur.

## Çalışma yolları

- Güncel veya önceki tarla kararında veri hazırlığı açılabilir. Tarihli inceleme o kararın kesim anından ve parsel sınırından okur.
- Aynı günün iki sulama kaydı sıfır ve uygulama bildiriyorsa ikisi birlikte gösterilir. İstasyon ölçümü ve bölgesel tahmin arasındaki fark saha hatası olarak sınıflandırılmaz.
- Takvim, varsayım incelemesi ve sezon defteri aynı araştırma paketinde saklanabilir. Paket, kayıtlar arasındaki ilişkileri ve SHA‑256 özetini içerir.
- Toprak profiline bağlı prob dosyası, kalibrasyon süresi, coğrafi sınır, ölçüm saati, tekrarlı okuma ve katman bütünlüğü kontrolünden sonra kabul edilir.
- Model yönetimi yetkisi olan kullanıcı geçmiş sonucu ve tahmin anındaki girdileri inceler. Üretim önerisi gölge aday seçimiyle değiştirilmez.

Yerel işletme yapılandırması ve başlangıç adımları [pilot kılavuzunda](AGROMAX_OS_WATER_PILOT.md) bulunur. Migration dizisi `0026_learning_study_packets` sürümüne kadar eklemeli ilerler. 
