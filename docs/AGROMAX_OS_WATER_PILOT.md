# AgroMax OS · Öğrenen Tarla Zekâsı pilotu

## Yerel kullanım

Pilot, **Architect → Tarla Zekâsı** içindeki **Tarla karar pilotu** bölümünde açılır. Sekme aynı işletme ve parsel bağlamını kullanır. İşletme yöneticisi bağımsız su modeli sınamasını buradan başlatabilir.

1. İzole çalışma veritabanına `0015_learning_water_pilot` dahil migration’ları uygula.
2. API ve işçi için `AGROMAX_FIELD_LEARNING_ENABLED=true`, `AGROMAX_WATER_PILOT_ENABLED=true` ve `AGROMAX_WATER_PILOT_ORGS=<işletme kimliği>` tanımla. Normal çalışmada mevcut Terra Brain işçisi ve onun işletme listesi kullanılır. Tek süreçli yerel testler `AGROMAX_TERRA_BRAIN_SERVERLESS=true` ile küçük işleri aynı sunucuda tamamlayabilir.
3. Parselde Edirne, Tekirdağ veya Kırklareli konumunu ve aktif kışlık buğday sezonunu kaydet. Pilot, beyan edilen ilin yanında Trakya koordinat kapsamını da kontrol eder. Kışlık buğday, sezon kaydında açıkça belirtilmelidir.
4. Araştırma’dan ölçülmüş toprak profili, başlangıç gününden son tamamlanan güne kadar günlük meteoroloji ve günlük gerçekleşen sulama yükle. Sulama yapılmadığı gün için `0` gir. Aynı kaynaklarla kayıtlı ve alternatif takvimi kullanan ilk başarılı su dengesi koşumunu oluştur. İşçi aynı toprak sürümü ve başlangıç günüyle, eksiksiz yeni meteoroloji ve sulama sürümleri geldikçe dengeyi yeniden kuyruğa alır.
5. Sağlayıcının tarihli hava tahmini CSV’sini yükle. Su dengesi önceki günde kapanıyorsa tahmin dosyası yayın gününü de kapsamalı. Bu durumda yayın günü hava tahminiyle tamamlanır ve ek sulama varsayımı açıkça görünür. 1, 3 ve 7 günlük hesap, gereken tüm günleri içeren ufuklarda açılır. Yalnızca gerçekleşen hava verisi varsa geçmiş su dengesi görüntülenebilir.
6. Sonuç geldiğinde tam kök profili ölçümünü **Kök bölgesi nem ölçümü ekle** bölümünden kaydet. İlgili günlerin gerçekleşen sulama kaydı tahminin varsayımıyla uyuşuyorsa hata tablosunda tahmin, profil üzerinden hesaplanan açık ve aralarındaki fark görünür.

Örnek parsellerde gösterilen eğitim verisi gerçek kalibrasyona veya bağımsız saha sınamasına alınmaz. Tarihli rapor kaydedildiği andaki girdileri dondurur. Sonradan gelen ölçümün eşleşmesi değerlendirme arşivine eklenir. CSV’de kaynak adı, gözlem tarihi, yöntem, birim ve kullanım izni korunur. NASA POWER yağışı bölgesel bağlamda kullanılır. Standart meteoroloji ızgarası 0,5° × 0,625° olarak gösterilir. [NASA POWER veri servisleri](https://power.larc.nasa.gov/docs/services/)

## Tahmin doğruluğunun izlenmesi

Tarla karar pilotu, mevcut fiziksel model ile sabit durum referansının saha ölçümleri karşısındaki hatasını her ufukta ayrı izler. Aynı parsel, sezon ve geometri sürümünün son 120 günündeki ölçümlerden gün başına tek eşleşme alınır. Son sekiz gün, tahmin ufku kadar ayrılmış en az on önceki eşleşmeyle karşılaştırılır. Son eşleşmenin 21 günden eski olduğu seriler veri bekler.

Ortalama mutlak hata hem önceki seriye hem sabit durum referansına göre kötüleştiğinde ve hatalar aynı yönde biriktiğinde ilgili ufuk ölçüm ister. Pilot, yalnızca bu ufka dayanan bir su uyarısının yerine kök bölgesi ölçümü önerir. Tahmin değerleri, izleme pencereleri ve kaynak kimlikleri tarihli raporda korunur. İzleme eşikleri pilot kuralıdır ve saha performansı yeni ölçümlerle değerlendirilir.

## Sınama ve geri dönüş

| Kabul kapısı | Kanıt |
|---|---|
| Tarihli tarla durumu | Kayıt kesimi, eski rapor erişimi, kaydın dondurulmuş girdilerden yeniden üretimi ve geç yüklenen hava kaynağı testi |
| Su dengesi | FAO‑56 örnek 37’nin yayımlanmış 0,1 mm tablosu için 0,15 mm tolerans, bağımsız yedi günlük iz, sulama sıfırı ve eksik gün, iki planın su ve maliyet farkı |
| Öğrenme | ET katsayısı taraması, zamansal sıralama, 2 km tampon, farklı kalibrasyon ve aralık grupları, ileri tarihli son test ve aynı gözleme karşı üç modelin hata raporu |
| Çiftçi ekranı | 1440 px masaüstü ve 390 px mobilde iki planı açma, tarih seçme, rapor indirme, nem profilini girme ve hesaplanan hatayı görme |
| Sürekli çalışma | 20 özdeş istek, iki işçi, eski denemeyi geçersiz kılma, işletme izolasyonu, önceki ve yeni şifreli yedeklerin geri yüklenmesi ve yerel Windows istemcisinin gerçek Qt WebEngine penceresinde pilotu açma |

Bilimsel bağımsız sınama testleri bilinen sonuçlu, açıkça etiketli kontrollü girdiler kullanır. Gerçek saha için ayrı sezonlar ve bağımsız parsellerden izinli veri toplandıkça aday hata ve kapsama raporu değerlendirilebilir. Yönetici, uzman ölçütlerini ilk testten önce gerekçesiyle kaydeder. Bu ölçütler yöntem sürümü boyunca sabit kalır. Adayın etkisi gölge tahminde izlenir. Çiftçiye giden öneri fiziksel model ve görünür saha kanıtlarına dayanır. [FAO‑56 Bölüm 8](https://www.fao.org/4/x0490e/x0490e0e.htm)

Pilot bayrağını kapatmak yeni pilot işlerini ve paneli devre dışı bırakır. Kayıtlı rapor ve ölçüm eşleşmeleri saklanır. Sonuçları silmeden önceki API sürümüne dönülebilir. Kod, yerel test ve Windows doğrulaması bu teslimin kapsamındadır.
