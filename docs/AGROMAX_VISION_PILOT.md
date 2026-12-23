# AgroMax · Öğrenen görüntü analizi pilotu

**14 Aralık 2026.** Bölüm 1'in ikinci adımında tek görev drone RGB ortomozaik üzerinde yabancı ot segmentasyonu. Architect → İmza 3D içindeki **Yabancı ot görüntü analizi** görüntü yükleme, konumlu inceleme, etiketleme, model karşılaştırma ve yayın kararını açar. Tarla Zekâsı, Saha ve Filiz, gerçek görüntüden gelen son geçerli bulguyu aday olarak okuyabilir.

Birinci adımda **fiziksel Pixhawk kabulü ertelendi**. Firmware, USB telemetrisi, kamera, araçta görev kabulü ve operatörlü uçuş kaydı saha listesinde açık. Önceki simülasyon ve arşiv kabulü korunuyor. [Donanım kabul notları](AGROMAX_DESKTOP.md#bölüm-1-saha-donanımı-pilotu)

## Hizmetler ve kayıtlar

- TypeScript, parsel ve işletme yetkisini doğrular. Kalıcı görüntü, etiket ve iş kayıtlarını PostgreSQL verisinde tutar. Orijinal GeoTIFF, önizleme, maske, GeoJSON, ONNX ve SafeTensors dosyaları kullanıcı profilindeki özel nesne dizininde kalır.
- Ayrı Python süreci kuyruktan iş almak, sahipliğini yenilemek ve tamamlamak için yerel API ile JSON üzerinden konuşur. FastAPI yalnızca loopback sağlık probu sunar. Windows başlatıcı betiği analiz ve eğitim için ayrı işçi süreçleri açar. Hatalı veya süresi dolmuş eski deneme sonuç yayımlayamaz. Yeniden alınan iş yeni bir deneme dizinine yazar.
- Görüntü SHA-256 ile kaydedilir. Rasterio parsel dışında ve NoData bölgesinde analiz üretmez. İş, 96×96 döşemeler ve 64 piksellik çıktı adımıyla ilerler. GeoJSON vektör incelemesi, GeoTIFF maskesi ve model sürümü aynı sonuca bağlıdır. Haritadaki GeoJSON en büyük 300 bölgeyi gösterir. Tam raster maske bütün geçerli alanı kapsar.
- İlk kodlayıcı Hugging Face üzerindeki **MobileNetV3 Small** ağırlıklarının sabit revizyonudur. Dosya modeli yüklemeden önce SHA-256 ile denetlenir. Ön eğitimli kodlayıcı sabit kalır. AgroMax'in piksel segmentasyon başlığı PyTorch'ta öğrenir. Her aday ONNX olarak dışa aktarılır ve PyTorch çıktısıyla eşleştirilir. Windows üzerindeki ONNX çıkarımı CPU kullanır. [Hugging Face model kaydı](https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k/tree/76b303ec28c466e9df37f4745dfb7aef20ab87ae)

## Öğrenme ve yayın

Operatör, incelenen alanı ve içindeki yabancı ot bölgelerini ayrı çokgenlerle işaretler. Model maskesine bağlı düzeltmeler aynı görüntü ve analiz kimliğine yazılır. Yönetici onayı, geometriyi sürümlü eğitim etiketi yapar. Görüntünün incelenmemiş pikselleri öğrenmede yok sayılır.

Eğitim için görüntüler ayrı eğitim, doğrulama ve test parsellerine atanır. Aynı görüntü, aynı parsel veya çakışan bir parsel farklı bölümlere taşınamaz. Önceki koşum bölümleri de denetlenir. Doğrulama grubunda eşik seçilir. Test alanlarında aday ve referans aynı piksellerde ölçülür. İlk referans fazla yeşil kanal kuralı, sonraki referans varsa onaylı ONNX sürümüdür. Raporda IoU, hassasiyet, yakalama, yanlış alarm ve parsel bazında farklar bulunur.

Yayın kararı ayrı onay ister. Yanlış alarm ve kapsama sınırı, bağımsız parsellerde iyileşme ve önceki sürüme göre gerileme kontrol edilir. Etkin model yeni aday eğitilirken çalışmaya devam eder. Önceki onaylı modele dönülebilir. İsteğe bağlı eşik kurulduğunda sistem etkin modelin **mevcut eğitim görüntülerine** ait yeterli sayıda yeni onaylı düzeltmeden otomatik aday işi açar. Yeni bir tarlayı eğitim kümesine katmak için kullanıcı bölüm atamasını yapar.

## Yerel çalıştırma ve kabul

Windows PowerShell'de projeden çalıştır:

~~~powershell
.\scripts\Start-AgroMaxVisionPilot.ps1 -Prepare -Build
~~~

Betik Python 3.12 ortamını ve doğrulanmış başlangıç ağırlığını bir kez hazırlar. Sonraki açılış için parametresiz çalıştırılabilir. Üretim dağıtımında özellik kapalıdır. Yerel servis 127.0.0.1'e bağlanır. Pilotun gerçek çekim deposu test veritabanından ayrıdır.

Otomatik kabul komutu **node scripts/check-vision-pilot.mjs**. Bu test için **data/vision-venv**, doğrulanmış **data/vision-encoder.safetensors** ve ticari derleme kullanılır. Modelin saha genellemesi ayrı kabul gerektirir. Saha şeridinde eğitime başlamadan önce en az 3 eğitim, 2 doğrulama ve 3 bağımsız test parseli gerekir. Bunlar ilk yayın kapısının tabanıdır. İlk format 8 bit RGB GeoTIFF, tek yüklemede 50 MB ve 16 milyon piksel. Pilot, saha izni kullanıcı tarafından doğrulanmış görüntüleri kullanır.

## 14 Aralık kabul sonucu

Beş ayrı sentetik RGB GeoTIFF üzerinde kalite kontrolü, ilk PyTorch eğitimi, ONNX analizi, haritada düzeltme, ikinci eğitim, onay ve geri alma uygulandı. İkinci model aynı iki ayrılmış test parselinde piksel IoU’sunu **%71,7’den %88,2’ye**, yakalamayı **%81,9’dan %96,8’e** çıkardı. ONNX ve PyTorch arasındaki en büyük fark 0,000004’ün altında kaldı. Çıktıda dört aday bölge ve NoData değerleri korunmuş bir GeoTIFF maskesi üretildi.

Takip eden onaylı düzeltme otomatik aday eğitimi açtı ve etkin sürüm yerinde kaldı. Geçici iş hatası ve işçi yeniden başlatması denendi. İkinci deneme tek sonuç yayımladı ve eski deneme reddedildi. İşletmeler arası erişim kontrolü, yinelenen eğitim isteği, geçersiz veri bölümü ve model geri alma doğrulandı. 1440×1050 tarayıcı sınamasında Architect’te gerçek harita etkileşimiyle bir etiket taslağı çizildi ve kaydedildi.

Sonuçlar sentetik test düzeneğine aittir. Gerçek parsellerde doğrulanmış görüntü ve etiketlerle bağımsız saha performansı ölçülecek. Yerel pilot gerçek veri için hazır. Donanım hızlandırıcısı ve 1–2 GB VRAM kullanımı bu çalışmada ölçülmedi. Çıkarım Windows CPU üzerinde doğrulandı.
