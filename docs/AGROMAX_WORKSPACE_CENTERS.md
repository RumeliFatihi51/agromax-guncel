# AgroMax · Ana çalışma alanları

Üst çubuktaki **Çalışma Alanları**, Bölüm 1 ve 2'nin sekiz çalışma alanını açar. Parsel seçimi adresle taşınır. Direkt adresler ve önceki ekranlar eski çalışmaları açmaya devam eder.

| Alan | Ekranda çalışan akış |
| --- | --- |
| Görüntü ve Öğrenen ML | Sekiz görev, GeoTIFF yükleme ve geçerli piksel önizlemesi, saha etiketi düzeltme, eğitim/bağımsız test seçimi, sürüm onayı ve geri alma, JSON test sonucu. RGB akışı kaynak raster maskesi ve parsel sınırını kullanır. Bulutları kaynak maskesi işaretliyorsa dışlar. |
| Canlı Saha Sensörleri | Altı veri türünde son ölçüm, cihaz ve ölçüm türü bazında zaman grafiği, cihaz anahtarı oluşturma ve iptal. Son 100 kayıt ölçüm zamanıyla gösterilir, ekran açıkken dört saniyede bir yenilenir. |
| Hibrit Kalibrasyon | Harita, bölge ve sezon seçimi, saha ölçümleri, FAO‑56 ve yerel adayın Kc eğrileri, toprak kapasitesi, kök gelişimi, 1/3/7 günlük karşılaştırma ve sürümlü kaynaklar. Eksik girdiler tabloda belirtilir. |
| Ekonomi ve MRV | Bölgesel kârlılık ve su/karbon raporları, gerçekleşen reçete kaynakları, sürümlü rapor arşivi ve PDF/CSV/JSON. Yeni rapor hesabı gerçekleşen reçeteleri güncel kaynaktan okur. Arşiv raporları kendi girdilerini korur. |
| Reçete ve Operasyonlar | Bölge haritası, otomatik oran önerisi ve elle düzenleme, plan ve gerçekleşen farkları, GeoJSON, Shapefile ve ISOXML. Saha operasyonları aynı alanın ikinci görünümünde açılır. |
| İnternetsiz Saha | Seçili parselin indirilen paketi, taslak sayısı ve sınır çakışması bildirimi. Paket içindeki çevrimdışı harita üzerinden güncel sınır gözden geçirilir. |
| Kooperatif Merkezi | Öncelik sırası, mühendis ataması ve SLA, dış olay gelen kutusu. İşletme üyeliği olan parselden ikiz, reçete veya görüntü alanına geçilir. Kooperatif izni tek başına işletmenin özel parsel kayıtlarına erişim vermez. |
| Filiz Karar Asistanı | Üst çubuktaki Filiz paneli veya çalışma alanı üzerinden, seçili parselin ölçüm ihtiyacı, eski ve yeni önerisi ve saha sonucu görünür. |

Windows paketi, yerel görüntü işçisini ve mevcut model dosyalarını kullanır. Kurulumda işçi yoksa görüntü alanı bunu bildirir. Gerçek görüntülerde sekiz görevin yayın kabul durumu mevcut saha doğrulama raporunda ayrıca tutulur.
