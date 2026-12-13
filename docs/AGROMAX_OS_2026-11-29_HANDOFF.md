# AgroMax OS · Aşama 1–5 çalışma kaydı

29 Kasım 2026 • İkinci sezon • Yerel çalışma

Sonraki teslim için [Aşama 6 · Discovery Engine çalışma kaydı](AGROMAX_OS_PHASE_6.md).

Bu kayıt yapılan geliştirmeleri, Windows paketinde görülen sonuçları ve 6. aşamaya devreden işleri bir arada tutar. Teknik uygulama ve kabul ayrıntıları bağlantılı aşama belgelerinde kalır.

## 1. Windows ve QGroundControl

- Windows EXE, AgroMax’ın güncel arayüzünü ve Node tabanlı yerel sunucusunu birlikte başlatır. Yerel sunucu yalnızca `127.0.0.1:5173` adresini dinler. İşletme veritabanı ve yerel oturum anahtarı kullanıcı profilinde saklanır.
- QGroundControl, **Saha → Drone Kontrol** altında aynı Qt/WebEngine penceresinde açılır. **Saha → Uçuş planı** üzerinden kayıtlı parsel planı önizlenebilir.
- Güncel paket, mevcut Qt/WebEngine derlemesini yeniden kullanır. Başlatıcı, web bileşenleri ve örnek veri kurulumu günceldir. Normal açılışta yerel çalışma alanı açılır.
- Paket `outputs/AgroMax-OS/AgroMax OS.exe` dosyasından açılır. Yanındaki `desktop` ve `workspace` klasörleri çalışma zamanının parçasıdır. Eski kurulu uygulama yerinde kaldı.

[Windows mimarisi ve yerel derleme](AGROMAX_DESKTOP.md)

## 2. Ortak parsel hafızası

- **Tarlalar → Arazi Hafızası** parselin uydu arşivini, tarihli gözlemlerini, önceki sınır sürümlerini ve saha notlarını birlikte açar.
- Sezon, toprak, sulama ve maliyet kayıtları parsel bağlamına bağlıdır. Eski sınırla alınmış ölçümün güncel sınırla karşılaştırma koşulları ayrı izlenir.
- Çevrimdışı saha notları, bağlantı geri geldiğinde eşitlenir. Sürüm çakışması oluştuğunda kullanıcının incelemesi için kayıt korunur.
- Parsel seçimi, yeni Arazi Hafızası → Tarla Zekâsı → Ortak Tarla Kararı geçişlerinde taşınır.

[Parsel hafızası ve eşitleme](AGROMAX_OS_PHASE_2.md)

## 3. Öğrenen Tarla Zekâsı

- **Architect → Tarla Zekâsı** kayıtlı gözlemi, karşılaştırılabilir NDVI/NDMI değişimini, saha inceleme adayını ve eksik girdileri gösterir.
- Tarla kararı pilotu Trakya kışlık buğdayının kök bölgesi su dengesini kullanır. Sürüm, parsel sınırı, sezon ve hesap anında erişilebilen kaynaklar saklanır. Tahminler 1, 3 ve 7 gün için yeterli meteoroloji ve saha girdisine bağlıdır.
- Günlük su dengesi, uygulanan sulama ve neme dayalı saha sonucu eşleştirilir. Ölçüm derinliği yetersizse kayıt kendi ölçtüğü kapsamda kalır. Sonraki ölçümler tahmin hatasına ve model izlemeye bağlanır.
- Bölge dijital ikizi, kaynak anlaşmazlığı, olası nedenler, bölge ekonomisi ve ek ürün araştırma profilleri eklendi. Gölge model değerlendirmesi zamansal ve coğrafi ayrımla fiziksel model, sabit referans ve öğrenen adayı karşılaştırır.
- 95.000 satır hedefi karşılanmadı. Yeni ürün profillerinin bağımsız saha kabulü açık.

[Tarla Zekâsı temeli](AGROMAX_OS_PHASE_3.md) · [Su pilotu](AGROMAX_OS_WATER_PILOT.md) · [Bölge dijital ikizi](AGROMAX_ZONE_TWIN_PHASE_1.md) · [Neden analizi](AGROMAX_ZONE_REASON_PHASE_2.md) · [Bölge ekonomisi](AGROMAX_ZONE_ECONOMICS_PHASE_3.md) · [Ürün araştırması](AGROMAX_CROP_INTELLIGENCE_PHASE_4.md)

## 4. Platform genelinde Filiz

- Sağ alttaki Filiz paneli, açık ekran ve seçili parselin bağlamıyla açılır. Kayıtlı analiz, seçili araştırma bölgesi, saha görevi ve sulama senaryosu gibi desteklenen kaynakları gösterir.
- Yetkili kullanıcı uydu analizi başlatabilir. Görev ve rapor taslakları kullanıcı onayından geçer. Okuma, işletme ve parsel sahipliği kontrolleri sunucuda uygulanır.
- Yeterli kapsama sahip güncel NDVI düşüşü tek bir kaynaklı bildirim üretir. Bildirim ilgili analizi açar. Bayat veya sentetik gözlem bu uyarıyı üretmez.
- Yerel pakette Filiz’in kaynak rehberi ve paneli erişilebilir. Canlı sohbet ve fotoğraf inceleme sağlayıcısının gerçek servisle üretim kabulü açık.

## 5. Ortak tarla kararı

- Tarla Zekâsı saha ve kaynak geçmişini hazırlar, bilimsel motor su dengesini hesaplar, bağımsız denetim günlük su kütlesini, birimleri, stres günlerini, hacmi ve maliyeti kontrol eder. Tutarlı sonuç ilerler. Hatalı sonuç sabit girdilerden tekrar hesaplanır. Çelişki veya eksik ölçüm kontrol isteğine dönüşür.
- **Ana Sayfa → Bugün tarlalarda** güncel parsel önceliklerini gösterir. **Parseller arasında su ve bütçe dağıtımı** ortak zaman penceresindeki, aynı veri türüne sahip 2–20 parseli karşılaştırır. Sonlu arama sınırına ulaşıldığında sonuç kısmi olarak işaretlenir.
- **Ortak Tarla Kararı** önceki ve yeni hesapları, eşleşen hedef günlerdeki tahmin farkını, kaynak sürümlerini, karar gerekçesini ve saha sonucunu açar. Model kalitesi için bağımsız sınama çıktısı varsa aday, fiziksel model ve sabit referans aynı görünümde yer alır.
- Ana Sayfa’daki **Tarlanın geçmişinden bugünkü karara** bölümü, haritanın altında Arazi Hafızası, Tarla Zekâsı ve Ortak Tarla Kararı kartlarını sunar. Parsel ekranlarında kompakt gezinme, karar ekranında öne çıkan öneri, tahmin kartları ve denetim ayrıntıları bulunur.
- Windows paketi üç etiketli örnek parselle açılır. Örnek karar yeniden hesaplanarak doğrulandı. Gerçek çiftçi verisi ve canlı sağlayıcıyla üretim kabulü ayrı bir çalışmadır.

[Ortak tarla kararı, API ve kabul koşulları](AGROMAX_OS_PHASE_5.md)

## Test ve dağıtım kaydı

- Ortak karar tesliminde iki derleme ve tip kontrolü geçti. Geniş koşularda 101 sunucu ve 190 ticari altyapı testi geçti. Hedefli son turda 13 sunucu/API testi ile masaüstü, mobil ve Windows dahil 5 uçtan uca kontrol geçti.
- Arayüz güncellemesi sonrası iki derleme ve seçili parsel gezinmesini kapsayan masaüstü ile mobil testler geçti.
- Paket açılışında yerel işletme sunucusu, üç örnek parsel, yeni Ana Sayfa, Arazi Hafızası, Tarla Zekâsı, Filiz, Ortak Tarla Kararı ve uçuş planı ekranı kontrol edildi. QGroundControl’ün aynı pencerede açılması ayrıca gözlemlendi. Paket doğrulamasında gerçek drone bağlanmadı.
- Açık kabul işleri arasında gerçek cihazla USB telemetrisi, kamera ve simülasyon kayıtlarının parsel geçmişine otomatik dönüşü, canlı dil/görüntü modeli, uzun süreli üretim işçisi ve bağımsız saha doğrulaması var.
- GitHub ve Vercel’e değişiklik gönderilmedi. Windows paketi yerel olarak teslim edildi.

## Sıradaki aşama · Discovery Engine

İlk akış, işaretlenen bir tarla değişimini araştırma kaydına dönüştürecek. Motor birden fazla sınanabilir neden kuracak, her neden için destekleyen ve zayıflatan kanıtları saklayacak ve belirsizliği en çok azaltacak saha kontrolünü önerecek. Örneğin örtü gerilemesi için sulama farkı, hava stresi ve uydu gözleminin kalite sorunu aynı kaynak kesiminde incelenecek.

Yeni gözlem geldiğinde araştırma yeniden değerlendirilecek. Önceki hipotez, kullanılan kaynak sürümleri ve sonucun neden değiştiği açılabilecek. İlk yerel kabul, **bulgu → hipotezler → kanıt → saha kontrolü → yeni ölçüm → yeniden değerlendirme** zincirinin aynı parselde çalışmasıdır.

[Yol haritası](AGROMAX_OS_SEASON_2_ROADMAP.md)
