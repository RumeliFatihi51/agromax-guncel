# AgroMax 4.8 · Saha Mesh & İstasyon Kontrolü

**Çalışma Alanları → Saha Mesh & İstasyon Kontrolü** veya **Saha → Mesh ve İstasyon** üzerinden açılır. İstasyona parsel sınırı, sürüm, konum ve 4.2 araçları bağlanır. Başlangıç ağı örnek bir topolojidir. Düğümler ve bağlantılar JSON düzenleyicisinden değiştirilebilir. Kaydedilen değerler prova girdisidir.

## Ağ ve çevrimdışı çalışma

- Düğüm konumu, pil durumu, bağlantı RSSI/SNR, gecikme ve kayıp kullanılarak etkin ve yedek yollar hesaplanır. Yol gecikmesi bağlantı gecikmelerinin toplamıdır. Yol kaybı, her bağlantının bağımsız teslim varsayımıyla hesaplanır.
- Özel mesh modunda birden fazla röle geçişine izin verilir. LoRaWAN provasında doğrudan geçit veya bir röleyle geçit kullanılır. Bu model, gerçek radyo kapsaması veya LoRaWAN protokol uygulaması yerine kayıtlı bağlantı kalitesini değerlendirir. [LoRaWAN ağ yapısı](https://lora-alliance.org/about-lorawan-old/) ve [TS011 röle standardı](https://resources.lora-alliance.org/technical-specifications/ts011-1-0-0-relay).
- Sistem önce bağımsız bir ağ geçidiyle yedek yol arar, gerekirse aynı geçide farklı bir röle üzerinden ulaşmayı dener. Kontrol yolu kaybolduğunda keşif provası geri dönüşe geçer. İnternet bağlantısı kesilirken yerel yol sağlamsa prova sürebilir ve eşitleme kaydı bekler.
- Uygulama, 2D’de sunucuya alınmış gerçek kayıt sayısını ayrı okur. Provanın bekleyen veri paketi ve bağlantı dönüşü onayı simülasyon arşivine kaydedilir. Sentetik prova, gerçek 2D gözlem veya ölçüm üretmez.

## Takvim ve işçi

- Bağlı bir 4.2 keşif aracı ile Türkiye saati üzerinden günlük prova kurulur. İsteğe bağlı 4.2 planı aynı parsel, sınır ve araç sürümü üzerinden denetlenir. Takvim planı kayıtlı bir keşif şablonu olarak kullanır ve süre/enerji sınırını okur.
- Yerel sunucu açıkken veya ayrılmış işçi çalışırken, sıra PostgreSQL’den alınır. Aynı zaman dilimi ikinci prova veya ikinci 3.2 kaydı oluşturmaz. Gecikme 15 dakikayı aşarsa pencere iptal edilir. Eski sınır veya yetki kaybında yeni takvim işlenmez. Takvim provasının tüm aşamaları simülasyon saatinde yürütülür.
- Kapak, bakım kuyruğu, sıcaklık/nem, rüzgâr/yağış, enerji rezervi ve kontrol bağlantısı kalkış koşullarıdır. Kalkış öncesi geçici engel ertelemeye gider. Keşif sırasındaki kritik durum için dönüş ve iniş provası ile operatör uyarısı arşivlenir. Süreler gerçek araç performansı veya uçuş emniyeti tahmini olarak kullanılmaz.
- Takvim provası başladığında bağlantılı 3.2 **rehearsal** kaydı oluşturulur. Prova, ürün müdahalesi ya da fiziksel uçuş komutu göndermez. Şarj, güneş üretimi ve sabit tüketim varsayımları bu koşuda izlenir.
- `StationTelemetryAdapter` kapsamlı bir istasyon görüntüsü için kaynak, gözlem zamanı ve yapılandırma döndürür. Aktif yerel sağlayıcı yapılandırılmış prova girdisini okur. Bir sonraki saha kabulü üretici adaptörü, gerçek RF ölçümü, cihaz kimliği, batarya yönetim birimi, kapak/yer emniyeti ve donanım doğrulaması gerektirir.

## Doğrulama

`commercial/station/station.test.ts` alternatif yol, LoRaWAN röle sınırı, rüzgâr ve batarya kilidi, kesintide eşitleme, işlem tekrarı, PostgreSQL 17, işletme izolasyonu ve tek 3.2 kaydını kontrol eder. `e2e/station-mesh.spec.ts` masaüstü ve mobil ekranda yapılandırma, failover, havadayken rüzgâr nedeniyle geri dönüş ve arşivden yeniden açılışı doğrular.

