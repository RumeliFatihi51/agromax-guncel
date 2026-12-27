# AgroMax OS · İkinci sezon yol haritası

Durum: Sıra onaylandı. Geliştirme, kullanıcı açıkça «başlayalım» dediğinde Aşama 1 ile başlar. İlk çalışma yerelde yapılır. GitHub commit/push ve Vercel dağıtımı için kullanıcının ayrıca talimat vermesi gerekir.

## Güncel durum

- **Bölüm 4.8 · Saha Mesh ve İstasyon Kontrolü.** İstasyon, bakım ve günlük görev provası, alternatif ağ yolu, rüzgâr ve batarya kilitleri, 4.2/3.2/2D bağlantıları yerel pakete girdi. Fiziksel kovan ve LoRaWAN saha kabulü açık. [Yöntem ve kabul](AGROMAX_STATION_MESH.md)

- **Bölüm 4.6–4.7 · Bitki büyümesi ve toprak sağlığı.** FAO-56 kaynaklı referans çeşit kıyası, hasat ölçümü sapması, 5–10 yıllık NPK/karbon/tuz dengesi, 2A/2C kaynakları ve Filiz ölçüm kontrolü yerel Windows paketine girdi. Bağımsız çeşit denemeleri ve uzun vadeli laboratuvar saha kabulü açık. [Yöntem ve kabul](AGROMAX_AGRONOMY_TWINS.md)

### Sağlamlaştırma fazı · Görüntü analizi ve sıradaki kademe

Görüntü analizi eğitim hattı Windows paketinde çalışıyor. Bilimsel yayın kabulü başlangıç aşamasında ve sekiz görevden hiçbiri eşiği geçmedi. DINOv2 ve RF-DETR Small daha geniş saha verisiyle kapsamlı eğitimden geçecek. Eğitim, doğrulama ve son test farklı parsel, uçuş ve sezon gruplarına ayrılacak. Sağlıklı örnekler, benzer görünümlü hasarlar, çekim koşulları ve etiket kaynağı da kaydedilecek. [Saha kabul raporu](AGROMAX_VISION_FIELD_ACCEPTANCE.md)

| Görev | Eksik saha verisi |
|---|---|
| Yabancı ot | Farklı ürün, bölge ve büyüme evrelerinde uzman onaylı drone piksel maskeleri |
| Bitki çıkışı | Farklı yükseklik ve yoğunluklarda çekilmiş drone görüntüleri, tekil bitki kutuları ve elle doğrulanmış sayımlar |
| Hastalık belirtisi | Saha tanısıyla eşlenmiş, piksel etiketli drone görüntüleri ve sağlıklı karşılaştırma parselleri |
| Yaprak stresi | Stres türü ve saha ölçümüyle eşlenmiş piksel maskeleri |
| Don ve dolu | Ayrı olaylarda çekilmiş önce/sonra görüntüleri, uzman hasar maskeleri ve etkilenmemiş parseller |
| Su basması | Etkilenen ürün alanı ve su sınırlarının ayrı işaretlendiği drone çekimleri |
| Sıra boşluğu | Bağımsız tarlalarda doğrulanmış boşluk konumları ve kutuları |

Fiziksel Pixhawk kabulü, cihaz erişimi sağlanana kadar açık.

- **15 Aralık 2026 · Bölüm 1, Kademe 3.** Kalıcı raster ve uydu kuyruğu, özel depolama ve sensör alımı yerel Windows paketine girdi. PostgreSQL ve yerel S3 kabulü geçti. Gerçek bulut deposu, fiziksel cihaz ve ölçek testi üretim kabulünde açık. [Uygulama ve kabul kaydı](AGROMAX_FIELD_DATA_STAGE_3.md)
- **15 Aralık 2026 · Bölüm 1, Kademe 4.** Filiz’in saha değerlendirmesi, eksik veya çelişkili kanıtı ve sıradaki ölçümü gösterir. Yeni kayıt geldikçe öneri güncellenir. İlk akış sulama ve kök bölgesi su açığı için çalışır. [Uygulama ve kabul kaydı](AGROMAX_FIELD_DATA_STAGE_4.md)
- **15 Aralık 2026 · Bölüm 1, Kademe 5.** Filiz, Dijital İkiz, Araştırma ve Saha ortak değerlendirme sürümünü kullanır. Saha kontrolünün önceki önerisi, ölçüm kaynağı, sonraki önerisi ve değişen kanıtı birlikte saklanır. İlk kabul sulama akışı ve Windows paketini kapsar. [Uygulama ve kabul kaydı](AGROMAX_FIELD_DATA_STAGE_5.md)
- **16 Aralık 2026 · Bölüm 2A yazılım kabulü tamamlandı.** Bölge planı, düzenlenebilir sulama önerisi ve ekipman dosyaları Windows paketine girdi. Masaüstü ve mobil test kabulü tamamlandı. Fiziksel ekipman terminali ve arazi uygulaması saha kabulünde açık. [Uygulama ve kabul kaydı](AGROMAX_APPLICATION_LOOP.md)
- **16 Aralık 2026 · Bölüm 2B Hibrit Kalibrasyon.** Yerel Kc, su kapasitesi ve kök gelişimi adayları, kaynaklı ekran, tekrar üretilebilir geçmiş ve Windows paketi yazılım kabulünü geçti. Bağımsız tarla doğrulaması ve operasyonel yayın açık. [Yöntem, kullanım ve kabul](AGROMAX_HYBRID_CALIBRATION.md)
- **16 Aralık 2026 · Bölüm 2C ROI/MRV.** Bölge kârlılığı, girdi seçeneklerinin kaynak sınırlarıyla sıralanması ve su-karbon envanteri Windows paketine girdi. PDF, CSV ve JSON arşivi, yeniden üretim, işletme sınırı ve 2A/2B regresyonları geçti. Bağımsız su ve karbon saha doğrulaması açık. [Hesap ve kabul kaydı](AGROMAX_ROI_MRV.md)
- **Bölüm 2D İnternetsiz Saha Modu.** Parsel haritası, not, fotoğraf, gözlem, görev ve ölçüm kuyrukları Windows paketine girdi. Bağlantı dönüşü, kayıp yanıt, sınır sürümü çakışması, işletme izolasyonu ve fotoğraflı yedek geri yüklemesi doğrulandı. [Kullanım ve kabul kaydı](AGROMAX_OFFLINE_SCOUT.md)
- **Bölüm 2E Kooperatif ve Çoklu Çiftlik Merkezi.** Paylaşıma açık çiftliklerde risk sıralaması, ekip atama ve SLA takibi, ERP/meteoroloji/makine API ve webhook uçları Windows paketine girdi. Yerel kabul 200 çiftlik, 1.000 parsel, masaüstü ve mobil akışlar ile Windows açılışını kapsadı. Gerçek sağlayıcı bağlantılarının saha kabulü açık. [Kullanım ve entegrasyon sözleşmesi](AGROMAX_COOPERATIVE.md)
- **Bölüm 3.1 öncesi arayüz teslimi.** Bölüm 1 ve 2 araçları üst menüden doğrudan sekiz çalışma alanına açılır. Parsel bağlamı, işletme yetkileri ve önceki rapor sürümleri korunur. [Ekran ve kullanım kaydı](AGROMAX_WORKSPACE_CENTERS.md)
- **Bölüm 3.1 Bölgesel Tarım Zekâsı.** Kışlık buğday su stresi pilotu için paylaşıma açık eşleştirme, özel çalışma alanı, bölgesel erken uyarı ve bilimsel yayın kapısı eklendi. Gerçek bağımsız saha yayın kabulü açık. [Yöntem ve kullanım](AGROMAX_REGIONAL_INTELLIGENCE.md)
- **Bölüm 3.2 Canlı Keşif ve Müdahale Provası.** Yerel telemetri, tamamlanan görüntü bulgularının akışı, operatör kontrollü prova, 2A saha kontrolü taslağı ve MRV kaynak bağlantısı. Fiziksel yürütme ve yerinde kabul kapsam dışı. [Kullanım ve sözleşme](AGROMAX_LIVE_SCOUT.md)
- **Bölüm 3.3 Sezon Simülatörü ve Finans Kanıt Merkezi.** Ortak varsayımlarla 1.000–3.000 tekrar üretilebilir sezon koşulu, 2C kâr/zarar dağılımı, kritik evre riski, kuraklık eşiği ve doğrulanabilir PDF/JSON paketi. Puanlar senaryo araştırması için kullanılır. [Yöntem ve kullanım](AGROMAX_SEASON_FINANCE.md)
- **Bölüm 4.1 4D Fizik İkizi.** Kayıtlı DEM/DTM, katmanlı su hesabı, saatlik kütle kontrolü, iki planın 3D/kesit karşılaştırması ve Filiz saha kontrolü. Bağımsız gerçek saha kabulü açık. [Yöntem ve kullanım](AGROMAX_PHYSICS_TWIN.md)
- **Bölüm 4.2 Filo İşletim Sistemi.** İşletme envanteri, kaynaklı hedeflerden deterministik görev provası, zaman/alan ayrımı ve arıza sonrasında kalan işin yeniden planlanması. Fiziksel filo kabulü açık. [Yöntem ve kullanım](AGROMAX_FLEET.md)
- **Bölüm 4.3 Bölgesel Kaynak Takas.** Açık rıza, bantlı hasat/kapasite havuzu, deterministik eşleştirme ve çifte rezervasyonu önleyen iki taraflı onay. [Yöntem ve kullanım](AGROMAX_CLEARING.md)
- **Bölüm 5A B2B Ticaret Merkezi.** Kurumsal doğrulama, kademeli tarla pasaportu, güvenlik/moderasyon ve çift onay. Kullanıcı sırasına göre 4.4–4.8 ertelendi. [Kullanım ve sağlayıcı sözleşmesi](AGROMAX_TRADE_5A.md)
- **Bölüm 5B Pazar ve sözleşmeler.** Katalog, spot, vadeli, açık artırma, ters ihale, kooperatif havuzları, reçete tedariki ve 4.3 kapasite bağlama. [Kurallar ve kullanım](AGROMAX_TRADE_5B.md)

- **29 Kasım 2026.** Aşama 1–5, güncel yerel Windows paketi, arayüz düzenlemeleri, test sonuçları ve açık kabul işleri [ayrıntılı çalışma kaydında](AGROMAX_OS_2026-11-29_HANDOFF.md). Bu kayıt önceki aşamaların teslimini kapsar.

- **Aşama 1 · Çekirdek akış doğrulandı, kabul maddeleri sonraya bırakıldı.** Windows’ta AgroMax ve QGroundControl arasında aynı pencerede geçiş, kayıtlı plan açma ve son arayüz düzeltmeleri yerelde doğrulandı.
- **Aşama 1 · Açık maddeler.** SITL uçuş kaydının otomatik olarak parsel geçmişine bağlanması, gerçek cihazla USB telemetrisi ve kamera akışının doğrulanması, son arayüz düzeltmelerinin Windows kurucusuna paketlenmesi.
- **Aşama 2 · Ortak parsel hafızası.** Kayıt defteri, parsel sürümü ve bağlantı dönüşü eşitleme akışı için [uygulama ve kabul notları](AGROMAX_OS_PHASE_2.md).
- **Aşama 3 · İlk çalışan sürüm.** Değerlendirme motoru, düzenli parsel taraması ve saha geri bildirimi için [uygulama ve kabul notları](AGROMAX_OS_PHASE_3.md).

- **Aşama 3 · Tarla Zekâsı kapanış notu.** Kendi kapsamı içinde yüksek bir geliştirme düzeyine ulaşıldı. Piyasada fark yaratacak ölçekteki geliştirme ve 95.000 satırlık hedef bu teslimde karşılanmadı. Bölge dijital ikizi, neden analizi, ekonomi ve ürün araştırması yerelde doğrulandı. Yeni ürün profillerinin bağımsız saha kabulü açık. [Son teslim ve kabul notları](AGROMAX_CROP_INTELLIGENCE_PHASE_4.md)
- **Aşama 4 · Platform genelinde Filiz, yerel pilot.** Asistan açık ekranı, seçili parseli ve erişebildiği kaynakları birlikte kullanır. Uydu analizi, saha görevi ve rapor akışları kullanıcı onayıyla çalışır. Tarla Zekâsı işçisi, uygun NDVI düşüşünü kaynaklı bir Filiz bildirimi olarak yayımlar.
- **Aşama 4 · Test notu.** Canlı dil ve görüntü sağlayıcısı ile uzun süreli saha bildirimlerinin üretim kabul testleri henüz yapılmadı. Yerel pilot testleri geçti.
- **Aşama 4–5 · Filiz iş masası.** Kaynaklı taslaklar, onaylı görev ve rapor takibi, Tarla Zekâsı işçi kuyruğu, işletme genelinde karar incelemesi ve seçili raporun bağlamı Filiz’e bağlandı. [Bileşenler ve açık işler](AGROMAX_FILIZ_WORK_DESK.md).

- **Aşama 5 · Ortak tarla kararı.** İş bölümü, sonuç doğrulama, geçmişten yeniden hesaplama ve platformdaki ortak karar görünümü için [uygulama ve kabul notları](AGROMAX_OS_PHASE_5.md).

- **Aşama 6 · Discovery Engine, yerel pilot.** Tarla Zekâsı otomatik araştırma açıyor, saha sonucuyla değerlendirmeyi yeniliyor ve önceki sonucu koruyor. Filiz araştırmaya bağlanıyor. Masaüstü, mobil ve Windows kabuğunda izole verilerle doğrulandı. Açık maddeler gerçek tarla sezonları, canlı sağlayıcı ile uçtan uca doğrulama ve otomatik literatür taraması. [Uygulama ve kabul notları](AGROMAX_OS_PHASE_6.md)

- **Aşama 7 · Dinamik Dijital İkiz, Senaryolar ve Maliyet, yerel su pilotu.** Ortak başlangıç ve senaryo kayıtları üç ekranda ve Filiz’de kullanılıyor. Kaynaklı maliyet, hava duyarlılığı, uygulama kısıtları ve sonradan gelen ölçümle eşleştirme eklendi. Ekim, gübre, verim ve gelir için ürün modelleri ve gerçek saha doğrulaması açık. [Uygulama ve kabul notları](AGROMAX_OS_PHASE_7.md)
- **Aşama 7 · Sezon İkizi genişletmesi.** Ekimden hasat ve tahsilata kadar kayıtlı sezon planları, çoklu senaryo, iş ve nakit takvimi, parseller arası kaynak denetimi, Filiz, Saha ve Architect bağlantısı. Hasat ve fiyat varsayımları, ürün modelinin saha kabulünden ayrı tutulur. [Kullanım ve bilimsel kapsam](AGROMAX_SEASON_TWIN.md)

- **Aşama 8 · Architect ve ileri 3D analiz, yerel teslim.** Gerçek uydu ve arazi altlığı, kaynak pikselinden üretilen 3D sütunlar, tarih farkı, alan ölçümü, Discovery bulguları ve kayıtlı ikiz koşumları tek sahnede. Windows paketi, masaüstü ve mobil tarayıcı akışı yerelde doğrulandı. Canlı saha drone kabulü ve büyük nokta bulutları açık. [Uygulama ve kabul notları](AGROMAX_OS_PHASE_8.md)

- **Aşama 9 · Autonomous Farm, yerel pilot kabulü.** Saha planı ve kaynak çakışmaları, Discovery kaynaklı görev, Filiz vardiya özeti, drone hazırlığı, çevrimdışı gözlem ve gerçekleşen maliyet karşılaştırması yerel pakette. Masaüstü, mobil ve Windows kabuğu doğrulandı. Gerçek cihaz ve saha kabulü açık. 10. aşamaya yerelde geçilebilir. [Uygulama ve test çıktısı](AGROMAX_OS_PHASE_9.md)

- **Aşama 10 · Tarla Ağı, yerel pilot uygulandı.** Kaynaklı benzer parsel karşılaştırması, bağımsız gölge sınama, izinli dönem özeti, Filiz ve Saha bağlantıları izole veride doğrulandı. Bağımsız gerçek saha verisi ve işletmeler arası yayın kabulü açık. V2 kanıt denetimi, coğrafi kazanım aralıkları ve ileri kabul protokolü yerelde eklendi. 11. aşamanın bağımsız geliştirmesine teknik geçiş mümkün. Bilimsel kabul ve gerçek ağ yayını açık. [Uygulama ve test kanıtı](AGROMAX_OS_PHASE_10.md)

## Uygulama sırası

| Aşama | Kapsam ve kabul |
| --- | --- |
| 1. AgroMax OS ve QGroundControl | Kurulabilir Windows uygulaması. QGroundControl **Saha → Drone Kontrol** altında, doğrudan **aynı AgroMax penceresinde** çalışır. İlk kabul zinciri parsel seçimi → görev önizlemesi → simülasyon kaydının aynı parsele dönmesidir. Gerçek cihaz uyumluluğu ayrıca doğrulanır. |
| 2. Ortak parsel hafızası ve çok cihazlı çalışma | Uydu, hava, toprak, sensör, drone ve müdahaleler aynı işletme, parsel, sezon ve geometri sürümüne bağlanır. Windows, mobil ve web ortak veriyi kullanır. Çevrimdışı kayıt, eşitleme ve çakışma çözümü doğrulanır. |
| 3. Öğrenen Tarla Zekâsı | Parsel geçmişini izler, değişim ve risk adaylarını bulur, tahminleri gerçekleşen ölçümlerle karşılaştırır. Hata ve model kayması izlenir, aday modeller bağımsız verilerle test edilir. |
| 4. Platform genelinde Filiz | Ana Sayfa, Architect, Dijital İkiz, Saha ve Bitki Tanıma dahil her ekranda seçili parsel ve görev bağlamını kullanır. Sonuçları açıklar, izinli analizleri başlatır ve kaynaklı raporlar hazırlar. |
| 5. Bilimsel motor, algoritma ve yapay zekâ iş birliği | Fiziksel modeller, istatistik ve öğrenme yöntemleri sürümlenir. Ajanlar ortak görev kuyruğu ve bilimsel hafızayla çalışır. Çelişkiler, belirsizlik ve kaynak izleri görünür olur. |
| 6. Discovery Engine | Kullanıcı sormadan araştırma başlatabilir. Birden fazla sınanabilir hipotez kurar, destekleyici ve çürütücü kanıtları, geçmiş olayları ve bilimsel literatürü karşılaştırır. Belirsizliği en çok azaltacak ölçümü veya kontrollü deneyi önerir. Hipotezleri, reddedilme gerekçelerini ve hangi koşullarda geçerli olduklarını saklar. |
| 7. Dinamik Dijital İkiz ve Senaryolar | Sulama, gübreleme, ekim ve hava senaryoları ortak başlangıç koşullarında karşılaştırılır. Su, kaynak, maliyet, bitki gelişimi ve belirsizlik zamana bağlı görünür. Yeni saha ölçümü geçmiş koşumla eşlenir. |
| 8. Architect ve ileri 3D analiz | Gerçek arazi, drone ortofotosu ve uygun nokta bulutlarıyla indeks, topoğrafya ve tarih karşılaştırması. Nokta veya alan sorgusunda değer, tarih, kaynak ve çözünürlük görünür. Parsel geneli model çıktıları kendi ölçeğinde gösterilir. |
| 9. Autonomous Farm | Hava, su, zaman, bütçe, ekip, drone, robot ve sensör kısıtları ile görev taslakları ve ölçüm planları hazırlanır. Operasyon ilerlemesi, saha sonuçları ve onaylar kaydedilir. Desteklenen DJI ve MAVLink iş akışları cihaz bazında doğrulanır. Fiziksel müdahale bağımsız güvenlik kontrolleri ve operatör onayına bağlıdır. |
| 10. Earth Intelligence Network | İzinli ve uygun verilerle benzer parseller ve bölgeler karşılaştırılır. Bulguların farklı ürün, toprak ve iklim koşullarına aktarılabilirliği sınanır. Bilgi grafı ve gizliliği koruyan ortak öğrenme değerlendirilir. |
| 11. Özelleştirilebilir çalışma alanı | Rol bazlı modüller, varsayılan katmanlar ve görünümler. Widget ekleme, taşıma ve boyutlandırma. Bildirim önceliği, kanalı ve zamanı. İşletme, ekip ve kişisel düzenler cihazlar arasında eşitlenir. |
| 12. Arayüz yenilemesi ve son kabul | Gezinme, grafikler, tipografi, hareket ve kısayollar elden geçirilir. Windows, mobil ve web için performans, erişilebilirlik, veri bütünlüğü, senkronizasyon ve geri yükleme kanıtı alınır. |

## Aşama 7 · Uygulama planı

1. **Tarlanın başlangıç durumunu kaydet.** Parsel, sezon, ürün, toprak, kök nemi, hava ve saha işlemlerini tarihli bir başlangıç kaydında birleştir. Discovery Engine bulgularını ilgili bölgeye bağla. Ölçümleri, tahminleri ve veri boşluklarını göster.
2. **Senaryoları aynı başlangıçtan karşılaştır.** İlk teslimde mevcut FAO‑56 su dengesi motoruyla sulamasız, kayıtlı ve alternatif sulama takvimlerini dene. Yağış ve sıcaklık değişimlerini mevcut modelin desteklediği ölçüde karşılaştır. Ekim ve gübreleme etkilerini uygun ürün modeli ve saha verisi doğrulandığında aç.
3. **Sonucu gün gün göster.** Dijital İkiz’de zaman çizelgesi, Senaryolar’da yan yana karşılaştırma kullan. Su açığı, uygulanan su, stres günleri ve maliyet farkını göster. Belirsizlik aralığının kaynağını ve hangi varsayımların sonucu değiştirdiğini açıkla.
4. **Sonraki ölçümü önceki tahminle eşleştir.** Tarih, parsel sınırı ve ölçüm yöntemini kontrol et. Gerçekleşen değerle tahmini kıyasla, hatayı kaydet ve önceki koşumu kaynaklarıyla sakla. Filiz aynı koşumu açıklasın.
5. **Kabul zincirini doğrula.** Parsel seçimi, başlangıç durumu, senaryo karşılaştırması, saha ölçümü ve kaynaklı rapor akışını masaüstü, mobil ve Windows’ta sınayarak kayda geçir.

## Ürün kararları

- Tarla Zekâsı değişimi fark eder ve sonuçlardan öğrenir. Discovery Engine bunun nedenini araştırır. Filiz kullanıcıya açıklar ve yetkili araçları kullanır.
- Ana akış: farkı gör → nedenini araştır → sahada doğrula → sonucu aynı parsele kaydet → sonraki değerlendirmede kullan.
- Her aşamada kaynak izlenebilirliği, rol ve işletme kapsamı, veri kalitesi, bilimsel doğrulama ve geri dönüş değerlendirilir. Hipotez, ölçüm ve model çıktısı ayrı tutulur. Model güncellemeleri test ve onaydan geçer.
- Simülasyon, kayıtlı görev ve canlı donanım durumu açıkça gösterilir. Cihaz doğrulaması yapılmış iş akışları ayrı kaydedilir.

## Tarla Zekâsı · Yeni geliştirme programı

Önceki kapsam ve genişletme adayları [Tarla Zekâsı geliştirme programında](AGROMAX_FIELD_INTELLIGENCE_NEXT.md) kayıtlı. İlk hedef, kararın oluşturulmasından saha sonucunun ölçülmesine kadar çalışan bir döngü.

## Gelecek ürünler · Arazi Tasarım ve Uygulama

Bu fikir ürün listesine alındı. İlk büyük inovasyon seçimi olarak planlanmadı.

Üretici parselini kaydeder. AgroMax uydu gözlemlerini, harita ve arazi yüksekliğini, meteorolojiyi, varsa toprak profili, sulama ve saha ölçümlerini kaynak ve çözünürlükleriyle birlikte değerlendirir. Architect üzerinde ölçülmüş arazi ve parsel sınırı korunarak boş proje görünümü açılır. Kullanıcı ürün, ağaç, sıra, yol ve sulama altyapısını kendi tasarımına yerleştirir.

Filiz tasarım seçeneklerini açıklar ve alternatif çizer. Terra Brain, seçilen ürün veya ağacın ilgili bölgeye uygunluğunu sürümlü hesapla inceler. Çilek dâhil her tür için uygunluk yalnızca desteklenen ürün profili, bölge ve gerekli veriler varsa değerlendirilir. Eksik ölçüm ve belirsizlik görünür. Sulama seçenekleri su kaynağı, topoğrafya, ürün gereksinimi, kapasite ve maliyetle karşılaştırılır. Kullanıcı tasarımlar arasında geçer, değişiklikleri saklar ve uygulama sonrası saha doğrulamasını aynı projeye bağlar.

## Tur 2B + Faz 3 · Açık kabul listesi

- [ ] Gerçek yerel OCR sağlayıcısını bağla; kantar, laboratuvar ve ilan görsellerinde çıkarım doğruluğunu ve manuel incelemeye geçişi sınayarak doğrula.
- [ ] Sekiz yeni modül için bağımsız işletme, sezon ve saha sonuçları topla; öğrenen adayları holdout ile kıyasla, yayın eşiği ve olasılık kalibrasyonunu doğrula.
- [ ] Gerçek moderatör kararlarını etiketle; yanıltıcı ilan, mesaj, teklif manipülasyonu ve masum örneklerde yanlış alarm ile geri alma kontrollerini yap.
- [ ] Görüntü ve NPK/tuzluluk verilerinin doz, verim ve gelir etkisini bağımsız agronomik ölçümlerle kalibre et; doğrulanmış katsayıları 2A, 2C ve 3.3 motorlarına bağla.
- [ ] Fiziksel Pixhawk, istasyon, şarj, canlı rüzgâr/batarya telemetrisi ve LoRaWAN donanımıyla keşif taslağı ve güvenlik kilitlerini saha koşullarında doğrula.
- [ ] Filo arızasının 5B kapasite ilanlarına yansımasını eşzamanlı rezervasyon koşullarında ayrıca doğrula.
- [ ] Faz 4 kapsamındaki üretim güvenliği ve ölçeklenme işleri ayrı sırada ele alınacak.

Ayrıntılı uygulama ve test kanıtları: [Tur 2B ve Faz 3 teslim raporu](AGROMAX_TUR2B_FAZ3_TESLIM.md).
