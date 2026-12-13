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

## Kabul kapsamı

Kaynak yaması, web rotası ve plan aktarım düğmesi ayrı ayrı denenebilir. Yerel uygulamanın aynı pencerede geçişi için kurulu Qt/WebEngine derlemesiyle kabul testi gerekir. SITL uçuş kaydının parsele otomatik işlenmesi, fiziksel USB bağlantısı ve gerçek cihaz uygulaması ayrı kabul adımlarıdır. Web tarayıcısı, yerel Drone Kontrol erişiminin masaüstü istemcisine ait olduğunu açıkça gösterir.

Yerel doğrulamada masaüstü ve mobil tarayıcılar kayıtlı planı yeniden açıp hem normal dosyayı hem masaüstü inceleme dosyasını üretti. İki dosyanın içeriği eşleşti ve parsel kimliği korundu. Paketlenmiş Windows uygulamasının kendisiyle AgroMax açılışı, Saha alt sekmesinden yerel görünüme geçiş ve QGroundControl Plan görünümünde test planı açma doğrulandı. Test planı bağlı araç olmadan incelendi. SITL kaydı aktarımı ve cihazla operasyon ayrı kabul adımlarıdır.

## Tekirdağ yıllık örnek işletmesi

Windows yerel misafir oturumu ilk açılışta Tekirdağ, Edirne ve Kırklareli örnek parsellerini yükler. Tekirdağ kışlık buğday parselinin saha ve gider geçmişi Aralık 2025 ile Aralık 2026 arasını kapsar. Parsel, analiz ve rapor kimlikleri çalışma alanına özeldir. Başlatma tekrarlandığında kayıtlar çoğalmaz. Daha önce açılmış örnek işletme eksik kayıtları alır. Örnek olmayan dolu bir işletme için otomatik veri girişi yapılmaz.

Tekirdağ parselinde altı kayıtlı analiz, iki sezon, 19 gider, dört sulama kaydı, 15 değerlendirme ve 26 platform kaydı bulunur. Dört saha operasyonunun ikisi sonuç kaydıyla geçmişte tamamlanmış, ikisi taslaktır. Filiz kaynak rehberi aynı parselin kayıtlarını okur. Araştırma ekranı örnek su dengesi, tahmin ve ölçüm karşılaştırması koşumlarını açar. Rapor arşivindeki PDF'ler mevcut rapor işleyicisiyle hazırlanır. Uçuş planı ve prova için gerçek cihaz bağlantısı gerekmez.

Kayıtlar sentetik eğitim verisidir. Açık uydu kaynakları, canlı dil modeli, gerçek çiftlikler arası veri ve donanım kendi erişim koşullarına tabidir.
