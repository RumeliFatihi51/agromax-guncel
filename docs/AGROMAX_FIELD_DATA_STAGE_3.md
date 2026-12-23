# AgroMax · Kademe 3 saha verisi altyapısı

15 Aralık 2026. Yerel Windows ve izole PostgreSQL kabulü.

## Uygulama

- **Ortomozaiğin ve arazi modelinin işlenmesi.** Bir ortomozaik veya DTM dosyası en çok 500 MB olabilir. Windows dosyaları 1 MiB parçalarla özel yerel depoya yazar. Bulut istemcisi dosyayı boyuta bağlı, süreli bir PUT adresiyle doğrudan özel S3 deposuna yükler. Sunucu boyutu kontrol eder, ağır işlemi kalıcı kayda alır ve `202` döndürür. İşçi, değişmez deneme anahtarında kaynak kopyası oluşturur, SHA-256 hesaplar, GeoTIFF'i aralıklı okur ve PNG önizleme üretir. Bulut deposu özgün TIFF'i korur. Mevcut COG'lar doğrudan açılır.
- **Uydu işleri.** Sentinel parsel analizi mevcut iş sözleşmesini kullanır. İşçi Sentinel-1 radar ve Landsat raster isteklerini ayrı bir kuyruktan yürütür. Sonucun kaynak bilgisi ve özel JSON çıktısı aynı işe bağlanır. Arayüz işi sorgulayarak sonucu açar. Hafif katalog araması doğrudan sorgulanabilir.
- **Canlı sensör akışı.** Architect → İmza 3D içindeki **Canlı saha sensörleri** bölümünde kullanıcı bir parsel için cihaz kaydı açar ve cihaz anahtarını bir kez görür. Ağ geçidi `POST /api/v1/sensor-readings` uç noktasına en çok 200 ölçüm gönderir. Anahtarın yalnızca özeti saklanır ve anahtar iptal edilebilir. Sistem gözlem ve sisteme ulaşma zamanını ayrı tutar. Açık panel dört saniyede bir yenilenir. Yerel EXE'nin API'si loopback üzerinde çalışır. Uzak cihaz ağ geçidi için HTTPS üzerinden erişilebilen bir sunucu gerekir.
- **Kalıcı iş ve izolasyon.** PostgreSQL satır kilitleri ve süreli işçi sahipliği bir işi iki çalışanın aynı anda üstlenmesini önler. Süresi dolan bir deneme alınabilir ve eski denemenin yayımlama işlemi reddedilir. Ağ hatalarında üç toplam deneme sınırı vardır. Yayımlamada seçili parsel sınırı ve yetki yeniden kontrol edilir. Sensör kayıtlarında işletme, parsel ve cihaz ilişkisini veritabanı da zorunlu kılar. Cihazdan gelen bir olay kimliği aynı içerikle tekrarlanırsa tek ölçüm tutulur. Farklı içerikli tekrar `409` döndürür.

Sensör isteği, cihaz anahtarını `Authorization: Bearer …` başlığında taşır. Ölçüm kimliği aynı verinin yeniden gönderiminde korunur. Desteklenen değişkenler `soilMoistureVwc` (0–1), `soilEcDsM` (dS/m), `soilPh`, `airTemperatureC` (°C), `airHumidityPercent` (%) ve `rainMm` (mm).

```json
{
  "readings": [
    {
      "id": "probe-17-20261214-093000",
      "measuredAt": "2026-12-14T09:30:00+03:00",
      "values": { "soilMoistureVwc": 0.31, "soilEcDsM": 1.2 }
    }
  ]
}
```

## Staging ve üretim yapılandırması

1. Uygulama veritabanına `0050_durable_field_data.sql` dahil mevcut migration zincirini uygula. API ve işçi aynı veritabanına bağlanır. İşçi için ayrı bağlantı kimliği ve `AGROMAX_DATA_WORKER_ORGS` ile açık işletme listesi kullan.
2. API ve işçiye aynı özel Supabase Storage S3 deposunun kimlik bilgilerini ver. İşçide `AGROMAX_FIELD_DATA_REMOTE=true` kullan. Tarayıcıdan doğrudan yükleme için staging uygulama kaynağını CORS kuralına ekle. İmzalı PUT, gerekli başlıklar, boyut sınırı ve HTTP Range davranışını gerçek depoda doğrula. Geçici nesne temizliği yapılandırılacaksa yalnız bırakılan deneme ve yüklemeler değerlendirilir. Yayımlanmış kayıtların başvurduğu TIFF ve PNG anahtarları korunur.
3. Ayrı işçi `Dockerfile.terra-brain` ile derlenir ve `node dist/field-data-worker.mjs` komutuyla çalışır. Compose'daki `field-data` profili staging kurulumu içindir. Sentinel sağlayıcısı ve Landsat AWS raster erişimi gerekiyorsa bunları işçide de tanımla. İşçi sağlıklı çalıştıktan sonra API'de `AGROMAX_DATA_WORKER_MODE=dedicated` aç.
4. İzlenecek ilk ölçümler en eski bekleyen işin yaşı, yeniden alınan iş sayısı, iş süresi, reddedilen sensör paketleri ve nesne deposundaki geçici dosya hacmidir. Ayrı ortamda yük, sağlayıcı kotası ve yedekten geri dönüş kabulünü çalıştır.

## Doğrulama

| Kabul | Sonuç |
|---|---|
| Büyük GeoTIFF ve işçi kesintisi | PostgreSQL 17 üzerinde 89.398.020 baytlık test COG'u. 20 yükleme başlangıcı, 20 tamamlama çağrısı, gerçek işçi süreci zorla sonlandırıldı. Testte bekleme süresi kısaltılarak zaman aşımı oluşturuldu. İki işçiden biri ikinci denemeyi aldı ve tek yayın kaydedildi. |
| Sensör alımı ve işletme izolasyonu | HTTP üzerinden 2.000 olay teslimi, 100 kalıcı ölçüm, 1.900 yineleme. Farklı içerik `409`, iptal edilen cihaz `401`. İkinci işletme sensör, raster ve uydu çıktısını açamadı. |
| S3 sözleşmesi | TLS üzerinden çalışan yerel S3 test sunucusunda imzalı PUT, boyut kontrolü, kaynak kopyası, SHA-256, aralıklı GeoTIFF okuma ve geçici nesne silme. |
| Uydu | Canlı USGS kataloğu sekiz Landsat sahnesi döndürdü. Sentinel işi kontrollü sağlayıcıyla ikinci denemede tamamlandı, eski deneme yayımlayamadı. |
| Windows | Yerel EXE ve yerel API açıldı. Chromium üzerinden sensör paneli ölçümü 1440 ve 390 pikselde gösterdi. Raster `202` ile kuyruğa alındı, ardından PNG görüntülendi. |

Entegrasyon deneyi `node --import tsx scripts/check-field-data.ts` komutuyla tekrarlanabilir. `AGROMAX_FIELD_DATA_QA_DATABASE_URL` izole PostgreSQL, `AGROMAX_FIELD_DATA_TEST_COG` büyük GeoTIFF ve `AGROMAX_FIELD_DATA_LIVE_USGS=true` canlı Landsat katalog testi içindir. Deney için ayrı bir veritabanı kullan.

**Üretim kabulü açık.** Gerçek Supabase bucket bağlantısı, yetkili Landsat raster ve Sentinel işleme çağrıları, sahaya bağlı fiziksel sensör ve yüzlerce işletmeyle uzun süreli yük testi ayrı ortamda doğrulanacak. Fiziksel Pixhawk kabulü de donanım erişimini bekliyor.

**Fiziksel nem sensörü.** Deneme adayı, hacimsel toprak nemini RS485 Modbus RTU üzerinden veren SenseCAP S-Soil MT-02A. Windows için USB–RS485 üzerinden ölçümü okuyup AgroMax API’sine aktaracak köprü açık. Kabul sırası tek probdan gerçek ölçüm alma, ölçümü doğru parselde gösterme ve saha ağ geçidinde bağlantı kesilip geri geldiğinde kayıtların tekilleştiğini doğrulama. USB, Bluetooth ve LoRa üzerinden otomatik cihaz tanıma da açık.

**Geniş test turu.** Ticari test paketinde 227 testten 223'ü geçti, 2'si hata verdi, 2'si atlandı. Tarla Zekâsı testlerinde ürün zincirinin takip tarihi ve Discovery kaydının durum geçişi hata verdi. Bu iki hata veri işçisi kapalıyken yapılan tekrar koşusunda da görüldü. Mevcut senaryo tarayıcı testi 3D karşılaştırma görünümünü masaüstü ve mobilde bulamadı.

**Bölüm 2A takip doğrulaması.** Saha takibinde Türkiye iş günü kullanılarak iki Tarla Zekâsı regresyonu düzeltildi. 3D senaryo testi güncel ayrıntı panelini açıyor, her iki planın su açığını ortak günde API sonucuyla karşılaştırıyor ve drone arazi katmanı erişimini yeniden denetliyor. Bu test masaüstünde ve mobilde geçti.
