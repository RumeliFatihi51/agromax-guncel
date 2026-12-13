# AgroMax OS · Yerel kabul denetimi

3 Aralık 2026 · İncelenen Windows paketi `AgroMax-OS-Mavi-Calisma-Alanlari`.

Yüzde 100 ürün kabulü için her yol haritası hedefinin kullanılabilir, test edilmiş ve gerekiyorsa gerçek saha, sağlayıcı veya donanımla doğrulanmış olması gerekir. Yerel test hesabı, sentetik örnekler ve üretici verisi farklı kanıt düzeyleridir.

| Aşama | Erişim ve mevcut kapsam | Açık kabul |
| --- | --- | --- |
| 1 · Windows ve QGroundControl | **Saha → Drone Kontrol** ve **Uçuş planı**. Windows kabuğu, plan dosyası ve simülasyon akışları. | Gerçek cihazda USB telemetrisi, kamera ve uçuş kabulü. Simülasyon sonucunun otomatik olarak parsel geçmişine dönmesi için uçtan uca kanıt. |
| 2 · Parsel hafızası | **Tarlalar → Arazi hafızası**, **Tüm araçlar → Çevrimdışı erişim**. Kayıt, parsel sürümü, çevrimdışı not ve eşitleme akışları. | Gerçek işletme verileriyle çok cihazlı uzun süreli çalışma. |
| 3 · Tarla Zekâsı | **Architect → Tarla Zekâsı**. Karar hafızası, ürün bölgeleri, yeniden değerlendirme, gölge sınama. İşletme planı ve saha deneyleri ilgili sayfalarda **Tarla bağlamı ve araçlar** üzerinden açılır. | Ürün ve bölge genellemesi, bağımsız ileri tarihli saha sezonları ve uzman model yayını. |
| 4 · Filiz | **Filiz** ana ekranı, diğer ekranlardaki Filiz düğmesi ve **Filiz → Bitki Tanıma**. Kaynak rehberi, ekran bağlamı ve onay akışları. | Dil ve görsel modelle canlı uçtan uca kabul, uzun süreli bildirim teslimi. |
| 5 · Ortak karar ve bilimsel motor | **Architect → Araştırma**, **Tarla Zekâsı → Tarla bağlamı ve araçlar**. Terra Brain su hesabı ve izinli araştırma, Tarla Zekâsı, Dijital İkiz ve Filiz arasında sürümlü karar. | Geniş bilimsel ve ürün kapsamı, gerçek saha doğrulaması. |
| 6 · Discovery | **Architect → Tarla Zekâsı** içindeki Discovery. Hipotezler, karşı kanıt, saha ölçümü ve sürüm kaydı. | Otomatik bilimsel literatür taraması ve canlı saha verisiyle kabul. |
| 7 · Dijital İkiz, Senaryolar, Ekonomi | **Dijital İkiz → Senaryolar / Ekonomi / Maliyet defteri**. Su dengesi, sezon hesabı, kaynaklı plan karşılaştırması, gerçekleşen giderler. | Geniş ürün, ekim, besleme ve verim modellerini doğrulayan bağımsız saha kanıtı. |
| 8 · İleri 3D | **Architect → İmza 3D**, **Tarlalar → Uydu kaynakları**, **Saha → Uçuş planı**. 3D yüzeyler, arazi karşılaştırması ve uygun veriyle drone katmanları. | Her parsel için fotogerçekçi sağlayıcı kapsaması, saha drone kabulü ve büyük nokta bulutu ölçeği. |
| 9 · Saha operasyonu | **Saha → Görevler / Sezon ve saha / Reçeteler**. Planlama, kullanıcı onayı, kaynak çakışması, saha sonucu ve gider takibi. | DJI/MAVLink cihaz bazında ve gerçek sahada kabul. |
| 10 · Tarla Ağı | **Architect → Tarla Ağı**. İzin ve kalite kurallarıyla yerel benzer parsel pilotu. | Gerçek işletmeler arası yayın ve bağımsız model performansı. |
| 11 · Özelleştirme | **Hesap ve işletme** tercih alanı. | Yol haritasındaki taşınabilir, boyutlandırılabilir widget düzenleyicisi için çalışan arayüz ve kabul kanıtı bulunamadı. |
| 12 · Arayüz ve son kabul | Ortak gezinme, arama ve yeni çalışma ekranları Windows paketinde. | Tüm tarayıcı regresyonları ve üretime özgü uzun süreli performans, erişilebilirlik ve geri yükleme kabulü ayrı değerlendirilir. |

Yol haritasındaki Arazi Tasarım ve Uygulama, başlı başına sonraki ürün fikri olarak kayıtlı.

## Otomatik test sonuçları

| Kontrol | Sonuç |
| --- | --- |
| Tip kontrolü | Geçti. |
| Standart ve ticari yerel derlemeler | Geçti. |
| Sunucu | 113 geçti. |
| Ticari sunucu ve bilimsel çekirdek | 223 geçti, 2 atlandı. Atlananlar ayrı PostgreSQL örneğinde eşzamanlı işçi ve yayın davranışını gerektiriyor. |
| Geniş tarayıcı taraması | 130 senaryodan 55 geçti, 53 başarısız oldu, 22 atlandı. Masaüstü ve mobil, paketle aynı sunucu çıktısı ve izole örnek verilerle. |
| Odaklı masaüstü tekrarı | 7 senaryodan 5 geçti, 2 başarısız oldu. Prova, parselin kendi görüntü ve yükseklik katmanı, güncel ekranlar, Saha planlama ve yerel Windows pilotu geçti. Filiz ve çevrimdışı not senaryosu ilk tekrarda kaldı; aşağıdaki odaklı sonuçlar güncel durumu gösterir. |
| Gezinmeye uyarlanan test tekrarı | Discovery masaüstü ve mobil geçti. Filiz mobilde geçti. Masaüstü Filiz onayı başarısız kaldı. Çevrimdışı kayıt, iki tarayıcı arasında eşitleme ve değişen parsel sınırında kullanıcı onayı masaüstü ve mobilde sonraki tekrarda geçti. |

Geniş taramada geçen zincirler arasında mısır parselinden ekonomi ve Filiz'e aktarım, çiftlik planlaması, ortak karar paketleri, bölgeye özel su hesabı ve arşivi, Dijital İkiz, Tarla Ağı ve Architect'in veriyle çalışan 3D araçları var. Su kütlesi dengesi bağımsız günlük izle 1e−6 mm toleransında doğrulandı. Bu kanıt izole örnekleri kapsıyor. Gerçek parsellerde modelin tahmin başarısı için bağımsız sezon kabulü gerekiyor.

İkinci tur, yeniden tasarlanan sayfalardan kayıtlar ile bütçe, süre, kaynak ve saha sonucu iş akışını ayrıca doğruladı. Yalıtılmış ArduCopter SITL koşumu gerçek `.plan` dosyasını aldı, sanal uçuşu tamamladı, sanal inişi kaydetti ve daha sonra yeniden açıldı. Aynı parselin ortomozaik ve DTM görüntüsü ayrı senaryoda doğrulandı.

## Kesin bulgular

- Filiz'in parsel bağlamı, kaynağa bağlı teklif oluşturma ve onay zinciri mobilde geçti. Masaüstünde görev taslağı oluştu, ancak test edilen yerleşimde `.filiz-research` katmanı **Onayla ve kaydet** düğmesinin tıklamasını engelledi. Bu tekrar eden bir masaüstü etkileşim sorunu.
- Bazı eski tarayıcı kontrolleri kaldırılmış başlıklara, önceki oturum ekranına ve artık açılır bir menüde duran araçlara bakıyordu. Discovery'de menüyü açarak yapılan güncel test iki ekranda da kanıt dosyası indirme ve önceki değerlendirmeyi yeniden açmayı tamamladı. Kalan hataların tamamı bu nedenle açıklanmış sayılmaz.
- Saha bütçe senaryosu geniş koşumda eksik miktar uyarısına düştü ve temiz tek işçili tekrarda geçti. Bu akışın çalıştığı görüldü. Paralel regresyon paketi için güvenilir senaryo izolasyonu kanıtı açık.
- Canlı Mapbox Satellite isteği HTTP 429 döndürdü. Cesium ion, Google veri kümesi bilgisi ve karo ağacının kökü HTTP 200 döndürdü. Güncel menüden açılan Google 3D tarayıcı testi gerçek karoları test parselinde çizdi, kamera kontrollerini doğruladı ve haritaya döndü. Sağlayıcı kesintisi denemesinde önceki görünüm ve parsel seçimi korundu. Kapsama ve görüntü kalitesi bu parselin dışında ölçülmedi.
- Açık Sentinel-2 Earth Search arşivinden 30 Haziran 2025 sahnesi açıldı. NDVI katmanı, kaynak sahne kimliği, 88 geçerli hücre ve 2D harita doğrulandı. Güncel arayüze uyarlanan masaüstü tarayıcı testi ayrıca WDRVI, 3D sütun, iki tarihli fark, doğal renk PNG'si ve işletmeler arası erişim engelini doğruladı.
- Windows EXE açılışında Ana Sayfa, Hava durumu, Filiz, Ekonomi, Maliyet defteri, Saha ve Reçeteler açıldı. Drone Kontrol giriş noktası göründü. Bu ekran kontrolünde JavaScript istisnası kaydedilmedi. Yerel pilot, Windows WebEngine içinde de ayrı kabul testini geçti. Varsayılan Windows oturumundan Filiz durum sorgusu modelAvailable=false, guideAvailable=true döndürdü.

## Hazırlık kararı

Yerel geliştirme ve örnek veriyle ürün gösterimi için kapsamlı çalışan alanlar var. Tüm yol haritası hedeflerini kapsayan ürün kabulü henüz tamamlanmadı. Öncelik sırasıyla masaüstü Filiz onay etkileşimi ve tarayıcı regresyonlarının giderilmesi, gerçek sağlayıcı ve donanım kabulü, ardından bağımsız saha sezonlarında bilimsel model doğrulaması. Araştırma, Discovery, planlama ve karar geçmişinin bir bölümü birincil sekmelerin altındaki araç bölümlerinden açılıyor. Widget düzenleyicisi ve gerçek çiftlikler arası genel yayın bu pakette doğrulanmış ürün özellikleri arasında yer almıyor.

Test paketi için JSON modülü yükleme, izole test portu ve güncel ekran kontrolleri düzenlendi. Denetlenen EXE ve mevcut ekran davranışı değiştirilmeden doğrulandı. Denetim yerel yürütüldü.

## Ham kanıt

- `data/full-audit-browser.log` ve `data/full-audit-browser.json`
- `data/full-audit-commercial.log`
- `data/full-audit-secondary.log` ve `data/full-audit-secondary.json`
- `data/full-audit-navigation.log` ve `data/full-audit-navigation.json`
- `data/full-audit-native-smoke.log`
- `data/full-audit-build.log` ve `data/full-audit-build-commercial.log`
- `data/full-audit-offline-confirm.log`
- `data/full-audit-google-confirm.log`
- `data/full-audit-native-status.log`
- `data/full-audit-sentinel-3d.log` ve `data/full-audit-sentinel-3d.json`
