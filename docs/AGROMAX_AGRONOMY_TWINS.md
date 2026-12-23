# AgroMax 4.6–4.7 · Bitki büyümesi ve toprak sağlığı

İki ekran **Çalışma Alanları** menüsünden ve **Dijital İkiz** alt sekmelerinden açılır. Aynı parseldeki çalışmalar sınır, kaynak, yöntem ve sonuç sürümüyle arşivlenir. JSON dışa aktarımı dondurulmuş girdileri ve günlük veya yıllık sonuçları birlikte taşır.

## 4.6 · Bitki Büyüme & Çeşit Kıyaslama

- Kışlık buğday ve mısır için erkenci, dengeli ve geççi profiller vardır. Katsayılar varsayımlı AgroMax referans profilleridir. Ticari çeşit performansını belirlemek için farklı işletme ve sezonlardan çeşit denemeleri gerekir.
- Her profil aynı parsel, ekim, başlangıç suyu ve yönetim koşullarıyla çalışır. Kurak ve yağışlı senaryolar temel hava serisinin sıcaklık, ET₀, yağış ve radyasyon varsayımlarını değiştirir. Verim aralığı, olgunlaşan senaryolardaki minimum ile maksimumdur.
- Termal zaman evreleri sürer. Örtü gelişiminden günlük Kc hesaplanır ve Terra Brain’in FAO‑56 kök bölgesi fonksiyonuna verilir. Örtünün tuttuğu fotosentetik etkin radyasyon, sıcaklık, su ve kullanılabilir azot günlük biyokütleyi belirler. Kök ve toprak üstü kütle ayrı saklanır. Çiçeklenme ve tane dolumu sırasında biriken stres, hasat indeksini azaltır. v2, her kritik evredeki maruziyeti o evrenin termal zaman ilerlemesine göre tartar. v3, yıkanmayı kök bölgesinin su hacmiyle hesaplar ve temsili hava sıcaklığına ayrı bir yıllık döngü uygular. v1 ve v2 arşivleri kendi yöntemleriyle yürütülür.
- Mevcut kışlık buğday FAO‑56 arşivi, o çalışmanın hava serisini, kök bölgesi parametrelerini ve seçilen sulama takvimini sağlar. Kök bölgesi su kapasitesi arşivdeki derinlikten gelir. Arşiv dışında temsili hava kullanılır. Radyasyon dosyasına `source`, `version` ve `days: [{date, mj}]` girilir. `mj` birimi MJ/m²/gündür. Arşiv günlerinde radyasyon kaydı yoksa tarih tabanlı tahmin etiketi kullanılır.
- Hava serisi olgunlaşmadan kesilirse verim boş kalır. Su verimi net dane kg ve modellenen gerçek ET m³ ile hesaplanır. Hasat ölçümü profil ve olgunlaşma penceresiyle eşleşirse model sapması ayrı bir saha kaydına eklenir. Bu kayıt geçmiş koşuyu yeniden eğitmez veya değiştirmez.
- Soğuklanma ve fotoperiyot ayrı kalibre edilmedi. Temsili iklim ve referans profillerin gerçek tarla koşullarındaki doğruluğu yayımdan önce bağımsız denemeler gerektirir. [FAO AquaCrop hesaplama yapısı](https://www.fao.org/aquacrop/overview/calculation-scheme/).

## 4.7 · Toprak Sağlığı İkizi

- Tek tip tahıl, tahıl–baklagil–yağlı tohum münavebesi ve örtü bitkisiyle kontrollü gübreleme aynı başlangıç numunesiyle 5–10 yıl yürütülür. Su, sulama suyu EC, drenaj, elementel gübre ve toprağa dönen karbon senaryo girdileridir.
- Her yıllık adım mineral ve organik N, alınabilir ve rezerv P/K, aktif ve kararlı organik karbon ile tuz stoklarını taşır. Alınım, hasat, geri dönen kalıntı, mineralizasyon, fiksasyon, yıkanma ve kayıplar sonuç JSON’unda bulunur. Yıllık açılış + giriş − çıkış − kapanış farkı NPK ve tuzda kg/ha, karbonda Mg C/ha cinsinden 1e−6 sınırında kontrol edilir.
- Laboratuvar girdileri numune tarihi, derinlik, hacim ağırlığı, iri fraksiyon, kaynak ve yöntemle saklanır. Eksik her analit açıkça varsayım olarak işaretlenir. Uyumluluk sağlandığında 2C’nin parsel düzeyindeki karbon numunesi, başlangıç karbon stokunu besler. [Toprak karbon stoku örnekleme ve hesap çalışması](https://soil.copernicus.org/articles/4/101/2018/soil-4-101-2018.html).
- Onaylı 2A gübre reçetesi sürüm kanıtı olarak bağlanır. Ticari ürünün toplam kg değeri için elementel bileşim gerekir. Kullanıcı elementel N, P ve K oranlarını girer. pH ve EC sonuçları, modellere özgü tamponlama ve iletkenlik varsayımlarıyla hesaplanan araştırma göstergeleridir.
- Filiz son güncel, örnek parsel dışı koşudan kaynaklı ölçüm kontrolü çıkarır. Fiziksel uygulama, sahadaki uzun vadeli doğrulama ve otomatik gübre oranı yayını ayrı kabul gerektirir.

## Kabul

`commercial/agronomy/agronomy.test.ts` sayısal kapanışı, termal evreleri, ısıl şok hafızasını, kaynak bağlantılarını, tekrar üretimi, eski sınır arşivini ve işletme izolasyonunu sınar. Test aynı kapsamı temiz PostgreSQL 17 veritabanında ve yerel veritabanında çalıştırır. `e2e/agronomy.spec.ts` her iki ekranı, hasat kaydını ve sonuç arşivini 1440 ve 390 px genişlikte açar. Windows kanıtı mevcut Tekirdağ örnek parseliyle üretilir.
