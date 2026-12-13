# AgroMax OS · Aşama 8 · Uçuş Provası ve Architect ölçüm stüdyosu

## Uçuş provası

Saha → Uçuş Planı → **3D’de Simüle Et**. Dört motorlu ArduCopter planı oluştur veya seçili parselde kayıtlı bir QGroundControl `.plan` dosyasını içe aktar. Hazır plan ArduCopter olarak dışa aktarılmış olmalıdır. PX4 dosyasının uyumsuzluğu açıkça gösterilir. Karmaşık görevler, çitler, güvenli noktalar, doğrulanmamış irtifa çerçeveleri ve desteklenmeyen komutlar kabul edilmez.

- **Girdi.** Sunucu aynı işletme ve parselin güncel sınırını doğrular. Görev sırasını ve parametrelerini korur. Plan JSON içeriğinin SHA‑256 özetini, parsel sürümünü, rüzgâr girişini ve motorun kaynak commit’ini saklar.
- **Çalıştırma.** Yerel Windows motoru resmî ArduCopter SITL paketidir. Alt süreç her çalıştırmada yeni bir geçici dizin ve kullanıcı tarafından seçilemeyen ayrı loopback soketi kullanır. Akış gerçek donanıma ve mevcut QGroundControl bağlantısına yönelmez. Bu bilgisayarda PX4 için WSL2 bulunmadığından PX4/Gazebo koşumu açık kabul işidir.
- **3D ve oynatma.** Three.js arazi ağı Mapzen DEM ile yükseltilir. Mapbox Satellite görüntüsü parsel çevresinde daha yüksek yakınlaştırma seviyesinden alınır. Mapbox alınamazsa mevcut EOX Sentinel‑2 altlığı kullanılır. Parselle eşleşen drone ortomozaiği varsa yerel görüntü katmanı seçilebilir. Aracın konumu, yatışı, yunuslaması ve yönü SITL kaydından okunur. Arşiv oynatımı telemetri örnekleri arasında ilerler ve 1,5 saniyeden uzun boşlukta son kaydı tutar. Takip, serbest kamera, burun ve 2D görev haritası arasında geçiş yapılabilir. Plan, koşum izi ve karşılaştırma izi aynı koordinat sistemindedir. Zaman çizelgesi 0,5×, 1×, 2× ve 4× hızları sunar.
- **Görsel model ve fizik.** Orijinal araştırma quadcopter modeli `scripts/build-rehearsal-aircraft.py` ile Blender’da üretilir. Gövde ve pervane animasyonu temsili donanımı gösterir. Motorun fizik ortamı düz zemin kullanır. Açıklık raporu, DEM’de kalkış referansı ve arşivlenmiş bağıl irtifa üzerinden sonradan örneklenir. 5 m ve üzeri eşik kalkışa göre örnekleri ifade eder. Ölçülmeyen engeller, saha uçuş onayı, gerçek batarya ömrü, kamera kapsaması ve ilaçlama bu teslimin kabul kapsamı dışındadır.
- **Rapor.** Tamamlanma/iniş, uçuş süresi, iz uzunluğu, plan hattına yatay uzaklık, parsel dışı telemetri örnekleri ve varsa örneklenmiş açıklık indirilir. Kaynak plan, telemetri ve olaylar JSON arşivinde birlikte bulunur.

Yerel paket `outputs/AgroMax-OS-Phase8` altındadır. Bu bilgisayardaki Python 3.12 çalıştırıcısını ve paket içindeki `workspace/rehearsal-runtime` dizinini kullanır. Windows paketleme betiği `-RehearsalRuntime` ile aynı çalışma zamanı dizinini alabilir. Motor paketi, resmî ArduPilot kaynak commit’i `7881f7523ec89641bd8b12da40573f7bf38ea9d1`, çalıştırılabilir dosya SHA‑256 değeri `a27fdec6bed959b942b985db0386d9fd0c8326fb9be95a994f9acd36ce07eba7`. Arşiv Windows başlatıcısının yerel AgroMax kullanıcı verisine yazılır.

- [QGroundControl plan dosyası](https://docs.qgroundcontrol.com/Stable_V5.0/en/qgc-dev-guide/file_formats/plan.html)
- [ArduPilot SITL Windows paketleri](https://firmware.ardupilot.org/Tools/MissionPlanner/sitl/Stable/)
- [MAVLink görev protokolü](https://mavlink.io/en/services/mission)

### Fotogrametri görünümü

Uçuş Provası’nda **Görüntü kaynağı → Koordinatlı saha taraması** ile yerel klasör veya adres açılabilir. Yerel klasörün kökünde `tileset.json` ve kullandığı alt dosyalar birlikte bulunmalıdır. Klasör yalnızca açık oturumda okunur. Dosyalar yüklenmez, paylaşılmaz veya sunucuya kaydedilmez. Dış kaynaklar tarayıcıdan erişilebilir 3D Tiles adresi ve uygun CORS yanıtı gerektirir. Tarama, gerçek WGS84 coğrafi konumunda ve ellipsoidal yükseklik referansında hazırlanmış olmalıdır.

Varsayılan kaynak seçimi işletmenin seçili parseli ve sınır sürümünü izler. Aynı uygulama alanında kayıtlı 3D Tiles taraması varsa önce o açılır. Tarama bulunmuyorsa varsayılan Arazi Simülasyonu parselin doğrulanmış drone ortofotosu ve DTM verisini kullanır. Bunlar yoksa uydu görüntüsü ve bölgesel yükseklikten sahneyi otomatik kurar. Cesium ion yapılandırıldığında Google 3D ayrıca seçilebilir. Aynı parselde uydu görüntüsünün erişilememesi halinde yükseklik modeli ve temsili malzemelerle sahne açılır. Yerel tarama klasörü açık oturumla sınırlıdır. Aynı alan adındaki, sorgu anahtarı içermeyen tarama adresi parsel ve sınır sürümüyle bu cihazda hatırlanır. Yerel saha taraması token olmadan da çalışır. Yakın çekimde görünen ayrıntı seçilen kaynağın özgün geometrisi ve dokularıyla sınırlıdır. Görüntüleyici kalkış konumunda tarama yüzeyini örnekler, SITL’nin kalkışa göre irtifasını bu referansa bir kez bağlar ve uçuş boyunca bu referansı korur. Takip kamerası fare tekeriyle yaklaşır. Serbest kamerada sürükleme ve yakınlaştırma kullanılabilir. Kaynakta aranan kalkış yüzeyi veya erişim yoksa sahne bu durumu gösterir. Yeni görüntüleyici araziyi SITL fizik motoruna eklemez. Raporun arazi açıklığı Mapzen DEM üzerinden hesaplanır.

Drone taramasıyla gelen ölçülmüş DTM, parsel içinde yoğunlaşan bir üçgen ızgarasına aktarılır. Dış yükseklikle ortak geçerli örneklerden düşey fark tahmin edilir ve raster sınırında geçiş yumuşatılır. Görüntü motorları gerçek uçuş telemetrisini kullanır. Canlı paketler zaman içinde yumuşatılır ve son kaydın ötesinde konum üretilmez. Drone modelinin gövde, kompozit, metal ve optik yüzeyleri ayrı malzemelerdir. Ekranın fotoğraf çözünürlüğü kaynak çekimin kapsamına bağlıdır.

Canlı kaynak kabulü için `AGROMAX_SCAN_DEMO=1` ile yalıtılmış Strasbourg parseli kullanılır. Gerçek görüntü kaynağı Ville et Eurométropole de Strasbourg’un 2022 hava fotomaillağıdır. [Veri ve atıf koşulları](https://data.strasbourg.eu/explore/dataset/pm3d_2022/)

### Yakın arazi yüzeyi

Taramasız Arazi Simülasyonu uzakta uydu görüntüsünü, yakında metre ölçeğine bağlı toprak ve örtü malzemelerini kullanır. Normal haritaları ve dinamik ışık yalnızca görsel ayrıntıyı etkiler. Parsel sınırı ve yükseklik gerçek kaynaklardan gelir. Doku gerçek ekin sırası, engel konumu veya ölçülmüş yüzey pürüzlülüğü anlamına gelmez. Doğrulanmış ortofoto kendi geçerli alanında önceliklidir. Yakın yüzey malzemeleri Poly Haven’dan alınmış CC0 varlıklardır. [Brown Mud](https://polyhaven.com/a/brown_mud) · [Sparse Grass](https://polyhaven.com/a/sparse_grass) · [Withered Grass](https://polyhaven.com/a/withered_grass)

## Architect

- **Değişim Atlası.** Aynı yöntem ve ızgaraya sahip üç ila altı uydu gözleminde seçili indeksin hücre geçmişi karşılaştırılır. Sınıflar art arda iki değişim kanıtına ve toplam fark eşiğine dayanır. Geçersiz veri, gözlemin olmadığı alanı işaretler. Bağlı bölgeler piksel alanı ağırlıklı ve tıklanabilir.
- **Drone yüzey farkı.** Mevcut ortofoto ve DTM yükleme yolunu kullanır. Aynı düşey referans ve saha hizalaması kullanıcı tarafından onaylandıktan sonra iki tarih ortak geçerli alanda karşılaştırılır. Metre farkı, alan ağırlıklı ölçüm ve çizilen hatta fark kesiti açılır. Yerel LAZ tarayıcının işçisinde çözülür ve örneklenir. 220 MiB/8 milyon kaynak nokta sınırı, 65.000 görüntüleme noktası üst sınırı uygulanır. Kademeli 3D Tiles ve bağımsız saha hizalama kontrolü açıktır.
- **Kesit ve yüzey suyu.** Yükseklik, eğim, akış bağlantıları, sınır çıkışı ve olası birikim noktaları. A/B etkin yağış derinliği, aynı katkı alanına uygulanır. Dış havza, hendek, hidrolik taşkın davranışı ve ölçülmemiş toprak geçirgenliği hesap kapsamına girmez.
- **Saha kontrolü.** Discovery hedefi ya da varsa kontrol konumu bir saha incelemesine koordinat, araştırma sürümü ve analizle eklenir. Görev tarihini kullanıcı belirler. Filiz aynı Discovery kaydını kaynaklarıyla açabilir.
- **Kayıtlı inceleme.** İmza 3D kamera, katman, iki kaynak tarihi, kesit, alan ve ölçüm noktalarını mevcut sürümlü inceleme kayıtlarına yazar. Yeniden açarken parsel sınırı ve varsa drone kaynağı denetlenir. JSON dışa aktarımı kaynak ve ölçümlerle birlikte kamera konumunu taşır. HTML rapor görünüm anındaki harita görüntüsünü ve ölçüm tablosunu birlikte açar.

## Yerel kabul · 30 Kasım 2026

Tip kontrolü ve iki derleme geçti. 108 sunucu testi ve 4 uçtan uca kabul testi geçti. Mobilde Windows motoru ve yerel Windows kabuğuna özel iki test atlandı. ArduCopter, içe aktarılan izole kabul planını 110,7 simülasyon saniyesinde tamamladı ve indi. Koşum sayfası, arşivden yeniden oynatma ve JSON dışa aktarımı doğrulandı. LAZ yüklemesi ve görselli HTML rapor masaüstü ile mobilde açıldı. İki kontrollü DTM dosyasıyla masaüstünde 2 m fark doğrulandı. Gerçek drone ölçümlerinin bağımsız saha hizalaması açık.

Yenilenen 3D sahne için iki derleme, tip kontrolü ve 110 sunucu testi geçti. Yerel ArduCopter motoru içe aktarılan test planını 110,7 saniye simülasyon süresinde tamamladı. Arşivden yeniden oynatma, kamera geçişleri, rota katmanı ve JSON indirme doğrulandı. Son sahne Windows WebEngine içinde açıldı ve 390 piksel tarayıcı görünümünde kamera düğmeleri erişilebilir kaldı. Ekran görüntülerinde Mapbox Satellite ve Mapzen DEM kullanıldı.

Fotogerçekçilik güncellemesinde iki üretim derlemesi, tip denetimi ve 113 birim testi geçti. Strasbourg hava taraması üzerinde yerel plan uçuşu ve arşivden tekrar oynatma, koordinatlı yerel tarama klasörü, iki parsel arasında otomatik kaynak yalıtımı ve Windows WebEngine açılışı doğrulandı.

Taramasız yakın yüzey güncellemesinde her iki yapı, tip denetimi ve 113 birim testi geçti. Windows kabuğu, ArduCopter kalkış–iniş koşumu, yerel 3D Tiles ve iki parsel arasında kaynak seçimi ayrı uçtan uca testlerle doğrulandı. Temsili yüzey ekran görüntüleri `outputs/yeni-arazi-*.png` altında yer alır.

Bu teslim yerel çalışma alanı içindir.

### Aşama kapanış kontrolü

Masaüstü tarayıcı kabulünde kontrollü DEM ile iki noktalı yükseklik kesiti açıldı. 10 ve 20 mm etkin yağış için katkı alanından hesaplanan iki hacim doğrulandı. Sentetik Discovery bölgesi kullanılarak gerçek kayıt API’sine koordinat ve analiz kimliğiyle saha incelemesi yazıldı. Aynı parselin takvim görevi oluşturuldu. Koordinat ve analiz kimliği inceleme kaydında tutuluyor. İki arazi akışı birim testi ve Windows paketindeki ArduCopter ile planı yeniden oynatma testi geçti. Google 3D yakın görüntü denemesi açık gözlem olarak kalıyor. Mevcut görüntü kaynaklarıyla 9. aşamaya geçilebilir.

### Google 3D · Daha sonra yeniden ele alınacak

Mevcut arazi simülasyonu varsayılan kalır. Google Photorealistic 3D Tiles için Cesium ion ve Google başlangıç istekleri başarılıydı. Strasbourg deneme rotasında 35 m irtifada yakın detay 150 saniye içinde yüklemeyi tamamlamadı. Bu deneme nihai çözünürlüğü belirlemez. Dönüldüğünde iyi kapsanan bir kontrol konumunu ve AgroMax’ın birkaç gerçek kırsal parselini aynı kamera koşullarında karşılaştır. Ayrıntı yüklemesinin tamamlanmasını, kare akıcılığını ve kaynak başarısız olduğunda mevcut sahneye dönüşü doğrula. Üyelik kararını bu karşılaştırmadan sonra değerlendir. Bu çalışma 8. aşamanın yerel kapanışını engellemez.
