# AgroMax görüntü eğitimi

Python 3.12 ve NVIDIA CUDA destekli PyTorch kullanılan Colab, RunPod veya Kaggle oturumunda, depo kökünden:

```bash
python -m pip install -r worker/vision/requirements.txt -r worker/vision/requirements-detector.txt -r worker/vision/cloud_train/requirements.txt
```

CUDA derlemesi sağlayıcıda hazır gelmelidir. Ağırlığın yolu eğitim işleminin ortamına verilir. RF-DETR Small için `AGROMAX_RFDETR_SMALL`; DINOv2 için `AGROMAX_DINO_LARGE` / `AGROMAX_DINO_BASE` ve karşılık gelen `_SHA256` değişkenleri kullanılır.

```bash
python worker/vision/cloud_train/train_detector_cloud.py emergence datasets/licensed-emergence.json runs/emergence
python worker/vision/cloud_train/train_dino_cloud.py weed datasets/weed.json runs/weed --adaptation last-block
python worker/vision/cloud_train/export_and_pack.py runs/emergence release/emergence
```

DINOv2'nin dondurulmuş gövde ve son blok uyarlaması seçenekleri var. Son blok uyarlaması CUDA gerektirir. Altı maske görevi `weed`, `disease`, `stress`, `frost`, `hail`, `flood`. İki kutu görevi `emergence`, `row_gap`. Her komut bağımsız testteki ölçümleri `evaluation.json` dosyasına ve ağırlığı `model.onnx` / `model.safetensors` olarak yazar. `--cpu` ile açıkça istenen referans koşumu yapılabilir.

## Veri sözleşmesi

- Kök JSON alanları `task`, `format`, `samples`. Her örnek `split` (train, validation veya test), `field_group`, `flight_group`, `captured_on` (YYYY-MM-DD) alanlarını taşır. İleri tarihli test grubu, farklı parsel/çekim ve görüntü tekrar denetimi zorunludur. Kaynak grup bilgisi eksikse elle doğrulanmadan tam saha sınaması yapılamaz.
- `folders` ve `wheat_rust` biçimlerinde göreve göre `image` ve `mask` (0 arka plan, 1 hedef, 255 incelenmemiş) veya `image` ve `boxes` (piksel XYWH) verilir. Pas verisinde ayrıca kökte NWRD ZIP için `archive` ve örnekte özgün sahne kimliği `row` verilebilir. Kaynağın test bölümü korunur.
- `coco` için kökte `annotations`, örneklerde `image_id` alanı kullanılır. Bir hedef kategori, geçerli piksel kutusu ve gerçek görüntü boyutları gerekir.
- `ws_dino_weed_segmentation`, `WeedsGalore` ve `maize_seedling_msdd_detection` için kökte `parquet`, örneklerde `row` verilir. WeedsGalore'da `row` aynı maskeye ait kaynak bantların dosya kimliğidir. Özgün test bölümü korunur. MSDD'de çoklu filiz etiketi tek eğitim kutusudur. Kaynak görüntü ve etiketlerin ticari kullanım koşulları modele ait Apache-2.0 şartlarından ayrı incelenir.
- Farklı işletme/parselleri aynı çalışma içinde kullanmak için veri sahibinin izni ve gerçek grup bilgisi gerekir. Özel saha bildirimi, "license" (izinli SPDX tanımı veya "owner-authorized") ve "source" (kaynak/izin kaydı) alanlarını içermelidir. Bulut komutları aday sonuç üretir ve kayıtlı modeli etkinleştirmez.

## EXE ve dağıtım

`export_and_pack.py` gerçek test tensörleriyle FP32/FP16 çıktı farkını sınar ve imzasız aday bildirimi oluşturur. Yayın paketinde bağımsız saha kabulü, operatör onayı ve yayımlayıcının Ed25519 imzası gerekir. [Bildirimin şeması](../models-manifest.schema.json). İmzalanan baytlar `model_distribution.canonical(manifest)` çıktısıdır. `signature` 64 bayt imzanın Base64 değeridir.

Paketleyicide `-VisionRuntime` bağımsız Windows Python 3.12 dizinidir. `-VisionManifestUrl` HTTPS bildirim adresi, `-VisionManifestPublicKey` Base64 Ed25519 açık anahtarıdır. İmza anahtarı, Gemini ve uydu kimlik bilgileri merkezi sunucu ortamında tutulur. Model indirme URL'i ve yayımlayıcı açık anahtarı paylaşılabilir. Model önbelleği işletmenin veritabanına kayıt veya etkin model eklemez. Bir iş, kendi onaylı sürümünün özetini uzaktaki dosyayla bire bir eşleştirdiğinde dosyayı önbellekten alabilir.


## Kaggle T4 ×2 — tek defter

1. Resmi Kaggle hesabınızda GPU kotasının ve internet erişiminin açık olduğunu kontrol edin.
2. `agromax_kaggle_train.ipynb` dosyasını özel bir notebook olarak yükleyin. Accelerator ayarını GPU T4 ×2, Internet ayarını On yapıp Run All seçin. İlk ayar hücresi örnek sayısı, seed, öğrenme hızı, epoch, batch size ve NWRD onayını içerir.
3. Alternatif olarak resmi CLI'yi kurup hesabınızda oluşturduğunuz API kimlik bilgisini yerel CLI'ye tanıtın. Anahtarı kaynak koda veya notebook'a koymayın.

```bash
python -m pip install kaggle
python worker/vision/cloud_train/run_kaggle.py --username YOUR_KAGGLE_USERNAME
```

CLI, özel notebook'u gönderir, durumu izler, tamamlanınca ZIP ve SHA-256 dosyasını `data/vision-kaggle-out/` içine indirip doğrular. Hata varsa özel notebook günlüklerini inceleyip yeniden gönderin. `kernel-metadata.json` elle kullanılacaksa kullanıcı adı yer tutucusu değiştirilmelidir.

Kaggle'ın CUDA/PyTorch ortamı korunur. Eksik veya sürüm uyumsuzluğu olan yan bağımlılıklar (ör. RF-DETR için albumentations 1.x) sistem paketlerini miras alan ayrı bir ortama kurulur. Torch, torchvision, NumPy ve NVIDIA paketleri sabitlenir; eğitim öncesi aynı CUDA ve PyTorch sürümü doğrulanır. Varsayılan DINOv2 35 epoch, RF-DETR Small 45 epoch. İki GPU varsa farklı görevler paralel çalışır. `DRY_RUN_EPOCHS=1` yalnızca hızlı kontrol içindir. RF-DETR FP32 ONNX olarak paketlenir; DINOv2 FP16 adayının toleransı geçememesi halinde yalnızca FP32 dosyası kalır.

| Veri | Lisans | Kullanım |
| --- | --- | --- |
| [WeedsGalore](https://doidata.gfz.de/weedsgalore_e_celikkan_2024/README.md) | CC BY 4.0 | Yabancı ot maskesi ön eğitimi; tek araştırma tarlası |
| [GWHD 2021](https://zenodo.org/records/5092309) | CC BY 4.0 | Buğday başağı tespiti; filiz tespitinden ayrı görev |
| [FloodNet](https://github.com/BinaLab/FloodNet-Supervised_v1.0) | CDLA-Permissive-1.0 | Su baskını vekil maskesi; tek olay |
| [NWRD](https://zenodo.org/records/21672928) | Kayıt üzerinden dinamik doğrulama | Pas, `ALLOW_NWRD=True` gerektirir |
| [Maize Water Stress 2025](https://zenodo.org/records/20332029) | CC BY 4.0 | Uzamsal tamponlu tek ortomozaik; indeksle türetilmiş vekil etiketler |
| [UAVMultiCrop](https://zenodo.org/records/4890370) | CC BY 4.0 | Bitki sayımı; kaynak konum ve yıl ayrımı, özgün görüntü başına en fazla iki kırpım |

`PREPARED_CORPORA` ile önceden doğrulanmış veri klasörleri ve SHA-256 envanterleri bağlanabilir. `MAX_TASK_SECONDS` ile eğitim süresi sınırlanır. `recover_detector_cloud.py` ve `recover_dino_cloud.py`, yeniden eğitim harcamadan saklanan kontrol noktalarını özgün eşleşme sınırlarıyla yeniden dışa aktarmayı dener. `row_gap.py` ise gözden geçirilmiş bitki tespitlerinden, ölçülmüş sıra ve bitki aralıkları kullanılarak CPU üzerinde onaysız boşluk adayları üretir. Don/dolu uzman etiket sözleşmesi `field_damage_collection.md` dosyasındadır.

GWHD kaynak arşivi aralık okumaları ile örneklenir; istenirse resmi ZIP bağlanabilir. FloodNet tam arşivi yaklaşık 13 GB olduğundan yeterli geçici çalışma diski gerekir veya resmi ZIP ayrıca bağlanabilir. Ara arşivler ve eğitim önbelleği geçici alanda tutulur; Kaggle çalışma çıktısına yalnızca ZIP ve SHA-256 dosyası yazılır. Eksik grup/tarih bilgisi kaynakta yoksa null olarak saklanır. Genel veri setleri kaynak bölümlerini koruyan `public_pretraining` adayı üretir; AgroMax saha modeli kabulü için bağımsız parsel, uçuş ve zaman verisi gerekir. MSDD, CropAndWeed ve Agriculture-Vision ticari eğitim komutundan reddedilir.

`agromax_release_bundle.zip` içinde aday manifesti, değerlendirme, kaynak veri bildirimi, önceki skorların kaynakları, eğitim logları ve SHA-256 envanteri bulunur. Farklı veri setlerinde ölçülen skorlar doğrudan performans artışı olarak yorumlanamaz. Yayına alma her zaman bağımsız hedef görev kanıtı, imzalı manifest ve onay gerektirir.
