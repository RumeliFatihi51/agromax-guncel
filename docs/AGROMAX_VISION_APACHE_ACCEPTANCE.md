# AgroMax · Apache-2.0 görüntü hattı kabul raporu

## Yazılım teslimi

RF-DETR Small, bitki çıkışı ve sıra boşluğu görevlerinde yeni dedektördür. Seçimde Apache-2.0 COCO kaynağı, 512 piksel sabit giriş ve Radeon üzerinde ölçülen DirectML çalışma payı esas alındı. Doğrulanmış Roboflow COCO başlangıç kaydı SHA-256 `d81979a9213a2109345158ce9232668df4c1ae52e9b8db3f2ec0a8cbad959b33` ile sabitlendi. RF-DETR Small için 512 × 512 tek sınıf COCO eğitimi, PyTorch/ONNX eşleşme kontrolü, örtüşmeli döşemeler, NMS, GeoJSON ve bağımsız ölçümler bağlandı. Önceki dedektör kayıtları arşivde okunur. Yeni işi onaylamak için lisans kaydı, dosya özeti, mevcut saha kapıları ve kullanıcı onayı gerekir.

DINOv2 Large ve Base altı segmentasyon görevi için kullanılıyor. Yeni çalışma çok ölçekli renk, gölge ve döndürme artırımları, Focal/Dice kaybı, kosinüs öğrenme hızı ve doğrulama ile en iyi turu seçiyor. Bellek sınamasında Large 850 MiB deney bütçesini aştı ve Base'e geri düştü. Base ile ölçülen yerel tepe yaklaşık 401 MiB idi. CUDA son blok uyarlamasının çalıştırma testi bu Radeon cihazında yapılamadı.

## Gerçek saha verisi

| Kaynak ve ölçüm | Arşiv | Yeni aday | Yayın |
|---|---:|---:|---|
| ws_dino_weed_segmentation, 7 test kırpımı, IoU | %61,0 | %60,8 | Kaldı |
| ws_dino_weed_segmentation, sınır F1 (2 px) | %68,0 | %74,5 | IoU şartı geçilmedi |
| MSDD, aynı 6 görüntü / 272 kutu, mAP50–95 | %18,9 | %1,04 | Kaldı |
| MSDD, görüntü başına kutu sayım hatası | 16,0 | 45,3 | Kaldı |
| MatchPlant, aynı 7 kırpım / 213 kutu, mAP50–95 | %12,3 | %0,057 | Kaldı |
| MatchPlant, görüntü başına kutu sayım hatası | 7,9 | 30,4 | Kaldı |

DINOv2 kıyasında her iki koşum aynı 10 kaynak eğitim görüntüsü, 40 kaynak kırpımı, 2 doğrulama görüntüsü ve 7 test kırpımı kullandı. Yeni koşum bu kırpımlara çok ölçekli artırımlar uyguladı. Hassasiyet %69,3'ten %79,8'e yükseldi, yakalama %83,6'dan %71,9'a indi. Yanlış pozitif piksel sayısı 1.006'dan 495'e düştü. Daha az eğitim kırpımı kullanan ilk koşum %45,1 IoU verdi.

RF-DETR üç CPU turunda çalıştı. MSDD için arşivle aynı 26 eğitim kırpımı, 5 doğrulama görüntüsü, 6 test görüntüsü kullanıldı. Arşiv koşumu daha fazla tur kullandı. Yeni adayın eşik üzerindeki çağırması iki sayım setinde de sıfırdı. MSDD'nin çiftli veya üçlü filiz sınıfları tek kaynak kutu olarak sayıldı. Bir model etkinleştirilmedi.

RF-DETR FP32 ONNX, RX 6550M üzerinde gerçek 512 piksellik drone döşemesinde çalıştı. DXGI yerel süreç belleği yaklaşık 309 MiB tepe gösterdi. İlk 12 tekrarın 11 ısınmış tekrarında medyan 139 ms ölçüldü. Paketli Python'un altı tekrarlı kontrolünde medyan 54 ms ölçüldü. Model yüklemesi ayrı ölçüldü. Bunlar saha doğruluğundan bağımsız hız ölçümleridir. FP32 PyTorch/ONNX eşleşme kontrolünde fark 0,000008'in altında kaldı. FP16 dönüşümü üç gerçek MSDD girişinde 0,015 toleransını aşınca imzalanabilir aday bildirimi üretilmedi. DINOv2 başlığında üç gerçek girişle FP16 dönüşümü geçti. En büyük mutlak fark 0,000565 oldu. DINOv2 aday bildirimi imzasız ve yayın onayı kapalı kaldı.

## Dağıtım sınırı ve testler

Windows paketi Python 3.12.10, ONNX Runtime DirectML, RF-DETR Small COCO başlangıcı ve DINOv2 Base başlangıç dosyalarını içerir. Paketli Python ile gerçek DirectML çıkarımı ve ayrı tarayıcı/API akışı çalıştırıldı. Bu bilgisayardaki açık AgroMax örneği yerel portu kullanıyordu. Yeni paket ayrı portta sınandı. Temiz bir ikinci Windows bilgisayarında yerel pencere sınaması yapılmadı. Canlı, imzalı model bildirimi için HTTPS adresi ve yayımlayıcının Ed25519 açık anahtarı yapılandırılır. Canlı Gemini ve uydu için merkezi servis/kimlik bilgileri gereklidir.

- 115 sunucu testi geçti. 294 ticari test geçti. Ayrı PostgreSQL bağlantısı isteyen iki test atlandı.
- 7 Python lisans/imza/donanım ve veri sözleşmesi testi geçti. RF-DETR sentetik tespit/GeoJSON ve DINOv2 Large → Base işçi sınaması tamamlandı.
- Tarayıcı/API sınamasında sekiz görev, etiketleme, bağımsız model değerlendirme, onay, tekrar eğitim, işçi toparlanması ve geri alma geçti. Paketli Python işçisi RF-DETR adayını API üzerinden kaydetti ve eşik altındaki adayın etkinleştirilmesi reddedildi.
- Tip kontrolü, üretim derlemesi ve Windows paket derlemesi tamamlandı.

[Bulut eğitim komutları](../worker/vision/cloud_train/README.md) · [RF-DETR lisans ve ağırlık tablosu](https://rfdetr.roboflow.com/latest/learn/pretrained/) · [DINOv2 kaynak ve lisansı](https://github.com/facebookresearch/dinov2)
