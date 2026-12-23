# AgroMax Desktop · Aşama 1

AgroMax Desktop, sabitlenmiş QGroundControl 5.1.5 kaynağından üretilir. AgroMax çalışma alanı ve QGroundControl'ün yerel Fly, Plan, Analyze, araç yapılandırması, video ve ayar ekranları aynı Qt ApplicationWindow içinde çalışır. Masaüstü üst çubuğundaki Çalışma alanı ve Saha / Drone Kontrol düğmeleri arasında geçiş yapılabilir. Web görünümü geçişte kapatılmadığı için parsel seçimi ve ekrandaki taslak korunur. Uygulamanın Qt profili oturumu yeniden açılışlar arasında saklar.

## Yerel geliştirme

QGroundControl v5.1.5 etiketi **3a67d31f0c36bf3fe38ec52970d250a89d0aaf67** kaynak commit'ine çözülür. Temiz bir kaynak dizininde sırayla `node tools/qgroundcontrol/brand.mjs <qgc-kaynak>` ve `node tools/qgroundcontrol/desktop.mjs <qgc-kaynak>` çalıştır. C++ araç zinciri, eşleşen Qt 6.11.1 SDK'sı ve ek WebEngine/WebChannel modülleri gerekir. Python ortamında yukarı akış bağımlılıkları, kurulum paketi için NSIS gerekir.

```powershell
.\tools\qgroundcontrol\Build-AgroMaxDesktop.ps1 -Source <qgc-kaynak> -Qt <qt-sdk> -BuildDirectory <derleme-dizini> -Python <python.exe>
npm run dev
```

Yerel web geliştirme sunucusu 127.0.0.1:5173 adresinde çalışırken, ayrı bir PowerShell oturumunda:

```powershell
$env:AGROMAX_DESKTOP_LOCAL = '1'
& '<derleme-dizini>/install/bin/AgroMax-QGroundControl.exe'
```

Yerel ve normal modun web profilleri ayrıdır. Normal mod mevcut AgroMax bulut adresini açar. Bu çalışma yeni bir bulut dağıtımı veya üretim verisi geçişi gerektirmez. Kurulum paketinin bağımlılıklarını denetleyen Windows iş akışı elle çalıştırılır ve çıktıyı CI artefaktı olarak saklar.

## Parselden yerel Plan görünümüne

1. Saha → Uçuş planı altında parseli ve kayıtlı planı seç.
2. Windows istemcisinde **Drone Kontrol’de incele** düğmesini kullan. AgroMax, yetkili parselin kayıtlı plan sürümünü indirir ve yerel Plan görünümüne iletir.
3. Açık planın kaydedilmemiş değişikliği varsa, yerel gezinme engelliyse veya araç kuruluysa içe aktarım durur. İşlem tamamlandığında planın dosyadan yüklendiği kontrol edilir.
4. **Çalışma alanı** düğmesi AgroMax’a döner. Dosyayı indirme ve yerel plan inceleme akışları, araca yükleme ve görev başlatma işlemlerinden ayrıdır.

## Saha uçuş günlüğü ve çekim arşivi

Yerel Windows paketinde gerçek parsel sınırı kaydedilebilir ve güncellenebilir. **Saha → Uçuş planı → Uçuş arşivi** altında seçili parsele bir QGroundControl `.tlog` dosyası ve en fazla 12 JPEG/PNG eklenir. Ekrandaki toplam dosya boyutu sınırı 63 MB. QGroundControl logu, uygulamanın telemetri kayıt konumundan seçilir. Fotoğraflar aynı uçuşa aitse operatör tarafından birlikte eklenir. Fotoğraflar için bağımsız GPS eşleşmesi bu akışta yapılmaz.

Arşiv doğrulanabilir PX4 veya ArduPilot heartbeat kaydını, günlük yayınladıysa sürüm bilgisini, parsel içindeki konum örneklerinin sayısını ve gözlenen heartbeat boşluklarını gösterir. Boşluklar kayıttaki zaman farkını ifade eder. Boşluğun nedeni ve aracın o anda uyguladığı failsafe davranışı saha testi ile belirlenir. Konum örneklerinin tamamı seçili parsel dışındaysa yükleme reddedilir. Konum verisi bulunmayan bir günlük arşivlenirse kullanıcı eşlemesi olarak gösterilir. Aynı dosya paketi tekrar yüklendiğinde tek kayıt kalır. Sınır değişikliğinden önceki arşiv ayrı etiketle okunabilir.

Sanal ArduCopter koşumu, araca ait MAVLink çerçevelerini aynı parselin prova koşumunda ayrı bir `.tlog` olarak saklar. Prova ekranından indirilir ve fiziksel uçuş kanıtı sayılmaz. İçe alınan .tlog dosyalarında kaynak, operatörün seçtiği günlük dosyasıdır.

Günlük ve çekimler yerel kullanıcı profilindeki özel nesne klasöründe saklanır. Arka uç dosyayı göstermeden önce etkin oturumu, işletmeyi ve parsel erişimini kontrol eder. Bu akış paket destekli yerel çalışmaya açıktır. Toplu drone ham görüntüsü ve ortomozaik işleme ayrı veri alımı akışlarıdır.

## Kabul kapsamı

Kaynak yaması, web rotası ve plan aktarım düğmesi ayrı ayrı denenebilir. Yerel uygulamanın aynı pencerede geçişi için kurulu Qt/WebEngine derlemesiyle kabul testi gerekir. SITL telemetrisi ilgili prova koşumunda saklanır. Fiziksel USB bağlantısı, uçuş yazılımı ve sürümü, kamera, araca görev aktarımı ve gerçek saha uçuşu için cihaz bazında ayrıca kabul gerekir. Web tarayıcısı, yerel Drone Kontrol erişiminin masaüstü istemcisine ait olduğunu açıkça gösterir.

Yerel doğrulamada masaüstü ve mobil tarayıcılar kayıtlı planı yeniden açıp hem normal dosyayı hem masaüstü inceleme dosyasını üretti. İki dosyanın içeriği eşleşti ve parsel kimliği korundu. Paketlenmiş Windows uygulamasının kendisiyle AgroMax açılışı, Saha alt sekmesinden yerel görünüme geçiş ve QGroundControl Plan görünümünde test planı açma doğrulandı. Test planı bağlı araç olmadan incelendi. Fiziksel cihazla görev aktarımı ve saha uçuşu bu yerel incelemeden ayrı test edilir.

### Bölüm 1 saha donanımı pilotu

- **Windows ve simülasyon geçti.** Ayrı yerel veritabanında yeni parsel açıldı, 10 komutlu görev ArduCopter SITL'e aktarıldı ve simülasyon inişle tamamlandı. Prova 547 konum örneği ve 228.145 baytlık indirilebilir telemetri kaydı üretti. Windows arayüzünde aynı parsel seçildi. Telemetri ve sentetik kontrol fotoğrafı arşivlendi ve sayfa yenilenince tekrar açıldı.
- **Arşiv kabulü geçti.** Kesik günlük, hatalı fotoğraf, boyut limiti, yanlış parsel, eski sınır sürümü ve işletmeler arası erişim ayrı senaryolarda kontrol edildi. Aynı paket yeniden yüklenince mevcut kayıt kullanıldı. Eski sınırın arşivi geçmiş kayıt olarak gösterildi.
- **Plan dosyası kabulü geçti.** Masaüstü ve mobil tarayıcıda plan hazırlama, kaydetme, indirme ve yeniden açma test edildi.
- **Fiziksel kabul ertelendi.** 14 Aralık 2026 tarihinde cihaz erişilebilir değildi. Test bilgisayarında Pixhawk ve seri port görünmedi. Gerçek firmware sürümü, USB telemetrisi, kamera, araçta görev kabulü, bağlantı kaybında cihazın davranışı ve operatörlü saha uçuşu açık.

[Bölüm 1, ikinci adım · Öğrenen görüntü analizi pilotu](AGROMAX_VISION_PILOT.md)

## Tekirdağ yıllık örnek işletmesi

Windows yerel misafir oturumu ilk açılışta Tekirdağ, Edirne ve Kırklareli örnek parsellerini yükler. Tekirdağ kışlık buğday parselinin saha ve gider geçmişi Aralık 2025 ile Aralık 2026 arasını kapsar. Parsel, analiz ve rapor kimlikleri çalışma alanına özeldir. Başlatma tekrarlandığında kayıtlar çoğalmaz. Daha önce açılmış örnek işletme eksik kayıtları alır. Örnek olmayan dolu bir işletme için otomatik veri girişi yapılmaz.

Tekirdağ parselinde altı kayıtlı analiz, iki sezon, 19 gider, dört sulama kaydı, 15 değerlendirme ve 26 platform kaydı bulunur. Dört saha operasyonunun ikisi sonuç kaydıyla geçmişte tamamlanmış, ikisi taslaktır. Filiz kaynak rehberi aynı parselin kayıtlarını okur. Araştırma ekranı örnek su dengesi, tahmin ve ölçüm karşılaştırması koşumlarını açar. Rapor arşivindeki PDF'ler mevcut rapor işleyicisiyle hazırlanır. Uçuş planı ve prova için gerçek cihaz bağlantısı gerekmez.

Kayıtlar sentetik eğitim verisidir. Açık uydu kaynakları, canlı dil modeli, gerçek çiftlikler arası veri ve donanım kendi erişim koşullarına tabidir.
