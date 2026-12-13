# AgroMax OS · Aşama 8 · Architect ve ileri 3D analiz

## Kullanım

**Architect → İmza 3D**. Aynı sahnede parseli, uydu veya drone altlığını, topoğrafyayı, indeks rasterını ve araştırma alanını aç. Veri ve kamera kontrolleri sahnede kalır. Analiz veya tarih değiştiğinde harita nesnesi yeniden kurulmaz.

1. **Arazi ve kabartma.** MapLibre, kullanılabilir yükseklik döşemelerini ve parselin gerçek geometrisini kullanır. 2D görünümde arazi yüksekliği gösterimi kapatılır. Mapbox yapılandırıldıysa Mapbox Satellite, erişilebilirlik durumuna göre EOX Sentinel-2 veya yol altlığı kullanılır. DTM katmanı seçili ve yükseklik birleşimi kullanılabilir olduğunda kaynak durumunda gösterilir.
2. **Ölçüm ve fark.** Konumsal değer hizmetinin sunduğu indeksler, aynı raster ızgarasından üretilmiş 3D sütunları besler. Hücre şekilleri parsel dış sınırı ve boşluklarına kırpılır. Sütun boyu görseldir. Tek gözlemde yerel aralığa, fark modunda değişimin mutlak büyüklüğüne göre ölçeklenir. Farkın yönü renk ile kodlanır. Geçersiz değerler geometriye çevrilmez. [MapLibre fill-extrusion](https://maplibre.org/maplibre-style-spec/layers/#fill-extrusion)
3. **Alan, nokta ve topoğrafya.** Fark için önceki ve güncel kaynak, yöntem, birim, sınır, çözünürlük ve ızgara eşleşir. İki tarihte geçerli olan hücreler kullanılır. Nokta paneli kaynak değeri, önceki değer, fark ve çözünürlüğü gösterir. Kullanıcının çizdiği alan parsel sınırına kırpılır. Alan ortalaması kesişen piksel alanlarıyla ağırlıklandırılır. Histogram seçimi görüntüyü filtreler. GeoJSON, şekil, ölçüm özeti ve kaynak bilgilerini taşır. Topoğrafya tek bir ölçüm kaynağından hesaplanır. Eğim, bakı ve iki konum arasındaki kesitte çözünürlük sınırı korunur.
4. **Discovery, Filiz ve İkiz.** İşletme/parsel/sınır kapsamında yeniden doğrulanmış Discovery araştırması, kayıtlı çalışma hücrelerini, hedefi ve uygun kontrolü haritaya koyar. Filiz, seçili araştırma sürümünü veya kayıtlı bir rasterda seçili pikseli kaynak üzerinden yeniden okur. Saha verisi yoksa araştırma önerileri kendi kapsamıyla gösterilir. Su paneli, kaydedilmiş Dijital İkiz koşumunun plan, gün, su açığı, referans, hava duyarlılığı ve giderini açar. Parsel geneli model görseli bütün parsele uygulanır. Bölge görünümü, ayrı ve güncel bölge hesabı bulunan alanları gösterir. Bölgesel görünüm, seçilen sınır ve sezona ait kayıtlı ekonomi koşumunu varsa aynı sahnede açar. Her plan ve gün için yalnızca kendi bölgesini renklendirir. Bölgenin su açığı ve maliyet kaydına ulaşılabilir.

## Drone ve nokta bulutu

Ortofoto ve DTM mevcut izinli yükleme ve raster hizalama hattını kullanır. İmza 3D içinde yerel, sıkıştırılmamış LAS dosyaları açılabilir. Yatay WGS84 veya WGS84 UTM EPSG kodu ve metre cinsinden WGS84 elipsoit yüksekliği beyanı gereklidir. Geometri dışındaki noktalar atılır. 72 MiB ve 65.000 görüntüleme noktası sınırı vardır. Daha büyük nokta kümeleri için örnekleme işaretlenir. Yerel nokta bulutu Cesium’da okunur. LAZ, otomatik datum dönüşümü ve büyük saha dosyaları için kademeli 3D Tiles üretimi sonraki kabul maddeleridir. [Cesium nokta geometri API’si](https://cesium.com/learn/cesiumjs/ref-doc/PointPrimitiveCollection.html)

## Teknik kayıt

- `GET /api/v1/fields/:id/learning/architect` güncel sınır için yeniden hesaplanabilir Discovery araştırması ve tarama ızgarası projeksiyonunu döndürür. Mevcut sektör ve sulama kayıtları kullanılır.
- Raster farkı ve kırpma `shared/architect-spatial.js`, yerel nokta okuma `shared/architect-las.js`, harita ve ölçüm kontrolleri `FieldStudio.jsx`, `GeospatialMap.jsx` ve `ArchitectTools.jsx` içindedir.
- Kayıtlı bir indeks bireysel piksel verisi sunmuyorsa o indeks için 3D örnek üretilmez. Altlık fotoğrafının tarihi ve çözünürlüğü indeks rasterının tarih ve çözünürlüğünden bağımsızdır. Canlı anahtarlar ve gerçek drone saha verisi üretim kabulünde ayrıca doğrulanır.

Uçuş Provası, Değişim Atlası ve sürümlü 3D ölçüm incelemeleri [genişletme kaydında](AGROMAX_OS_PHASE_8_REHEARSAL.md).

## Platform genelinde 3D

- Ana Sayfa ve bölüm çubuğundaki 3D kısayolları seçili parseli açar. Filiz, konuşmada seçilmiş araştırma, senaryo veya uydu pikseli varsa ilgili kaydı taşır.
- Dijital İkiz ve Senaryolar kayıtlı koşumdan yan yana iki planı açar. Kamera ve gün iki tarafta eşlenir. Parsel geneli model, tarihe ve plana göre stres, kapasite, su kullanımı ve gider gösterir. Kök profili, mevcut tek katmanlı modelin çizimidir.
- Arazi Hafızası, aynı sınır ve uyumlu uydu verisinde seçilen zaman aralığını İmza 3D’ye taşır. Tarih oynatma ve aynı güne bağlı saha/sulama kayıtları sahneden açılabilir.
- Tarla Zekâsı ve Discovery, doğrulanmış araştırma kimliğini taşır. İmza 3D hedefe yaklaşır ve varsa kontrol noktasını gösterir. Bir kayıt başka parsel sınırına ait olduğunda yüklenmez.
- Maliyet, seçili koşum ve planı 3D’ye taşır. Bölge hesabının kapsamı kayıtlı sınır ve sezonla eşlenir. Tarife hesabı yoksa plan maliyeti bilinmiyor olarak kalır.
- İmza 3D topoğrafya araçları akışa katkı alanını mevcut DEM algoritmasıyla hesaplar. Düzlük, hendek, toprak geçirgenliği ve dış kaynaklı su hesaplanmaz. İsteğe bağlı etkin akış derinliği girişi ile belirtilen varsayımda potansiyel gelen hacim gösterilir.
- Uçuş Planı, rota, gözlem alanı ve kalkış noktasını 2D ile 3D arasında korur. 3D rota arazi yüzeyine yansıtılmış plan önizlemesidir. Görüntü kapsaması, gerçek uçuş ve engel açıklığı için kamera ve saha doğrulaması gerekir. Drone ortofotosu, DTM ve nokta bulutu İmza 3D üzerinden incelenebilir.

### Platform geneli genişletmenin kabulü

Tip kontrolü, iki üretim derlemesi, 104 sunucu testi ve 2 Discovery testi geçti. 11 uçtan uca kullanım testi masaüstü, mobil ve paketli Windows akışını kapsadı. Windows testi mobil projede atlandı. Bu çalıştırma, drenaj, tarih/indeks bağlantısı, Filiz’e dönüş, doğrulanmış iki planın ortak kamera ve zaman görünümü, bölgesel ekonomi ve uçuş planı dosyasının 3D önizlemesi ile mevcut LAS girişini içerir.

## İlk yerel kabul · 29 Kasım 2026

- Tip kontrolü, web ve Nitro üretim derlemeleri tamamlandı. Sunucu paketinde 104, ticari pakette 195 test geçti.
- Masaüstü, mobil ve Windows yerel paketi kapsayan kabul çalıştırmasında 9 test geçti. Yerel Windows testi mobil projede atlandı. Testler kameranın korunmasını, NDVI ve NDMI geçişini, tarih farkını, alan ve topoğrafya ölçümlerini, Filiz’in kaynak yeniden okumasını, kayıtlı parsel ve bölge senaryolarını, yerel LAS incelemesini, rapor ve maliyet akışlarını kapsadı. Tarayıcı kayıtları yalıtılmış işletme ve ölçüm girdileri kullandı.
- Mapbox Satellite, EOX Sentinel‑2 ve Mapzen erişilebilirliği örnek bölgede kontrol edildi. Görseller gerçek uydu/DEM altlığı üzerinde sentetik ve etiketli indeks verisi gösterir.
- Windows paketi `outputs/AgroMax-OS-Phase8` klasöründe. `AgroMax OS.exe`, yanındaki `desktop` ve `workspace` dizinleriyle birlikte çalışır. Yerel paket yayına alınmış kurucu veya saha kabulü değildir.
- Açık saha kabulü, gerçek drone ortofoto ve DTM hizalaması, farklı bölgelerde kaynak kapsamı, LAZ ve büyük 3D Tiles veri hacmi. Ürün modeli ve bölge ölçümü bulunmayan ikiz koşumları parsel geneli ölçeğinde kalır.
