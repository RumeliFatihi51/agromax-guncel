# AgroMax · Çok görevli tarımsal görüntü analizi

Architect → İmza 3D altında yabancı ot, hastalık belirtisi, yaprak stresi, don, dolu, su basması, bitki çıkış sayımı ve sıra boşluğu ayrı görevlerdir. Görüntü tekrar yüklenmeden onaylı birden çok görev kuyruğa alınabilir. Etiket sınıfı, eğitim bölümü, onaylı model, geri alma ve değerlendirme göreve göre tutulur. Önceki yabancı ot kayıtları aynı görev altında okunur. Hastalık ve stres çıktıları saha inceleme adaylarıdır.

Gerçek RGB segmentasyon işlerinde başlangıç DINOv2 Large. 512 piksel döşeme, 384 piksel çıktı adımı ve dondurulmuş kodlayıcı kullanılır. PyTorch segmentasyon başlığını CPU'da eğitir ve küçük başlığı ONNX olarak saklar. CUDA uyumlu ortamda dondurulmuş FP16 gövde PyTorch üzerinde çalışır. Uyumlu Windows sisteminde sabit ONNX gövde DirectML FP16 üzerinde çalışır. Large gerçek CUDA bellek taşması veya ölçülen DirectML bütçe aşımı verirse işçi Large'ı bırakıp Base dener. CUDA ve DirectML gövdelerine erişilemeyen kurulum CPU gövdesini kullanır. Bu teslim dondurulmuş gövde yolunu uygular.

Nesne görevleri doğrulanmış RF-DETR Small COCO ağırlığıyla tek sınıflı model eğitir. Değerlendirme IoU 0,50–0,95 üzerinde mAP ve görüntü başına ortalama mutlak sayım hatasını raporlar. Çokgen kutular parsel koordinatlarından piksele çevrilir. Analiz karelerindeki örtüşen tahminler bastırılır. Windows ONNX Runtime DirectML kuruluysa RF-DETR çıkarımı fiziksel DXGI adaptöründe çalışır. DXGI ayrılmış yerel süreç belleği örneklenir.

Kuyruk tek makinede aynı anda bir model işine izin verir. Lease süresi dolsa bile aynı yerel nesne deposunu kullanan işçiler işletim sistemi dosya kilidiyle aynı GPU üzerinde çakışmaz. Seri işler kendi ONNX oturumlarını ve ağırlıklarını açar. Yayın öncesinde bağımsız örnek ve görev bazlı metrik eşiği aranır.

## Bu Windows cihazında ölçülen

Radeon RX 6550M üzerinde 512×512 gerçek UAV kırpımıyla DirectML ölçüldü. Süreler 12 çıkarımın ilk çağrı çıkarıldıktan sonraki medyanıdır. DXGI sütunu işlemin örneklenmiş yerel GPU belleğini verir. Oturum başlatma süresi ayrı ölçüldü.

| Model | Örneklenen GPU tepe | Medyan çıkarım | Oturum açılışı |
|---|---:|---:|---:|
| DINOv2 Large FP16 gövde | 1.298 MiB | 856 ms | 5,14 sn |
| DINOv2 Base FP16 gövde | 401 MiB | 286 ms | 1,42 sn |
| Arşiv dedektörü COCO başlangıç çıkarımı | 215 MiB | 20,6 ms | 4,47 sn |

Windows GPU oturumları kullanılırken yerel DXGI bütçesi yaklaşık 3.443 MiB olarak örneklendi. DINOv2 doğrulanmış SafeTensors ağırlığından çıkarılan ayrı SHA-256 doğrulamalı ONNX gövdelerini kullanır. Bu cihazdaki PyTorch, önceki dedektörün eğitimine GPU aygıtı sunmadı. Önceki dedektörün eğitim ölçümü CPU kapsamındadır. [AMD destek tablosu](https://rocm.docs.amd.com/projects/radeon-ryzen/en/docs-7.1/docs/compatibility/compatibilityrad/windows/windows_compatibility.html) · [ONNX Runtime DirectML](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html)

800 MiB işlem sınırıyla yapılan ayrı işçi testinde DirectML Large için 1.298 MiB ölçtü. İşçi büyük gövdeyi kapattı, Base'e otomatik geçti ve eğitim ile çıkarım zincirini yaklaşık 401 MiB tepeyle tamamladı. Standart bütçeyle yapılan gerçek görüntü koşumunda Large seçili kaldı.

Yeni nesne hattı Apache-2.0 RF-DETR Small kullanır. Tablodaki eski nesne ölçümleri arşiv sonuçlarıdır. [RF-DETR ağırlık kaynakları](https://rfdetr.roboflow.com/latest/learn/pretrained/)

## Saha kabulü

Gerçek görüntü sınamaları, Project-AgML'nin yayımladığı UAV paketlerinin orijinal test ayrımını korur. Bu dış çalışmalar AgroMax'teki onay kapısını değiştirmez. Türkiye'deki üretici parselleri, farklı görüntü çözünürlükleri ve diğer altı görevin gerçek etiketli kabulü bekliyor. [Yabancı ot UAV veri seti](https://huggingface.co/datasets/Project-AgML/ws_dino_weed_segmentation)

## Kabul sonuçları

DINOv2 Large ve AgroMax başlığı, 10 eğitim ve 2 doğrulama görüntüsünden alınan merkez kırpımlarla çalıştırıldı. Yayımlanan ayrı test grubundan 7 gerçek UAV görüntüsünün birer 512×512 merkez kırpımında DirectML gövdesiyle IoU **%37,9**, 2 piksel toleranslı sınır F1 **%25,6**, hassasiyet **%38,7** ve yakalama **%95,2** oldu. 4.099 yanlış pozitif piksel vardı. Gövde yükleme sonrası özellik çıkarma, CPU başlık eğitimi ve değerlendirme 28,3 saniye sürdü. CPU referansı aynı ayrımda %39,9 IoU, %29,8 sınır F1 ve 133,2 saniye verdi. Her iki sonuç da yayın eşiğinin altında kaldı.

Arşiv dedektörünün sentetik duman testi model eğitimi, ONNX çıktısı, GeoJSON ve değerlendirme zincirini doğruladı. MSDD'nin orijinal video/tarih ayrımını koruyan 13 eğitim ve 5 doğrulama görüntüsüyle DINO'dan bağımsız olarak eğitildi. 6 ileri tarihli bağımsız test görüntüsündeki 272 etikette mAP50–95 **%16,9**, mAP50 **%53,9**, görüntü başına MAE **18,3** ve yanlış pozitif sayısı **62** oldu. Boş sayım referansı için MAE 45,3 idi. Çiftli ve üçlü çıkışlar veri setinde tek kutu olduğundan ölçüm etiketli nesne sayısını kapsar. Eğitim ve değerlendirme CPU üzerinde 171,4 saniye sürdü. Aday ONNX modeli bir gerçek test görüntüsünde DirectML ile yaklaşık **214 MiB** örneklenmiş yerel GPU belleği kullandı. Aday saha yayın eşiğini geçmedi. [MSDD veri seti](https://huggingface.co/datasets/Project-AgML/maize_seedling_msdd_detection)

Yerel Windows paketi `outputs/AgroMax-OS-Goruntu-Coklu-Gorev` dizinindedir. EXE, yanındaki `desktop` ve `workspace` ile açılır. Kurulu Python ortamını ve doğrulanan model ağırlıklarını bu bilgisayarın AgroMax kullanıcı veri dizininden kullanır. Don, dolu, su basması, hastalık, yaprak stresi ve sıra boşluğu görevleri için saha etiketleri ve bağımsız model onayı bekler.
