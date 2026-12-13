# AgroMax OS · Aşama 9 · Saha operasyonları

## Kullanım

- **Saha → İş planı.** Günlük ve yedi günlük işletme işleri. Parsel, ekip, ekipman, saat, süre, öncelik, bağlı iş, su ve maliyet girilir. Günlük kapasite sınırları ve varsa parsel yağış eşiği plan değerlendirmesinde kullanılır. Eksik veya güncel olmayan hava tahmini açık gerekçeyle görünür. Alternatif saat taslağını yetkili yönetici onaylar. Önceki plan ve kullanılan tahmin kaydı saklanır.
- **Architect → Discovery ve saha kontrolü → Operasyon planına aktar.** Hedef veya karşılaştırma noktası sunucuda parsel ve geometri sürümüyle doğrulanır. Araştırma, inceleme sürümü, analiz kimliği, koordinat ve kontrol talimatı işe eklenir. Geçerlilik süresi geçen bir bulgudan görev onaylanamaz. Saha gözlemi uygun Discovery kaydına yazılır ve Tarla Zekâsı değerlendirme kuyruğuna eklenir. Yapılandırılmış nem ve derinlik görev kanıtında saklanır. Bu giriş tek başına kalibre edilmiş kök profili oluşturmaz.
- **Saha → Filiz vardiya özeti.** Sabahın onaylı işleri, gün içi plan engelleri ve tamamlanan işler aynı kayıtları kullanır. Seçilen görev Filiz’e kaynak olarak taşınır. Canlı dil modeli kapalıyken vardiya ve kaynak özeti uygulama verisinden üretilebilir.
- **Saha → Drone hazırlığı.** Kayıtlı cihaz profilleri ve yerel ArduCopter prova arşivi ayrıdır. Son prova aynı ekranda açılabilir. Destekleyen tarayıcıda mevcut salt okunur MAVLink paneli, operatör port seçerse durum ve son konum paketini gösterir. DJI, gerçek uçuş, cihaz bazlı bakım doğrulaması ve fiziksel görev kabulü açık saha işleridir.
- **Çevrimdışı saha.** Onaylı bir iş, koordinat, not ve kontrol listesiyle bu tarayıcıya alınır. Gözlem, ölçüm ve sıkıştırılmış JPEG cihazda saklanır. Bağlantı gelince Saha açıldığında tekrar güvenli eşitleme yapılır. Eski sürümden gelen gözlem ayrı bir alternatif olaydır. Yönetici kayıtları inceleyip güncel sonucu seçebilir. Çıkış, cihazdaki kopyayı temizler.
- **Sonuç ve tahmin.** Süre, su ve maliyet için plan, gerçekleşen ve fark gösterilir. Aynı parsel ve sınırdaki aynı tür işlerde en az üç kayıt varsa süre ve maliyet için medyan gösterilir. Örnek sayısı görünür kalır.

## Veri ve yetki

`commercial/db/migrations/0033_farm_operations.sql` eklemeli geçişi kayıt ve denetim olaylarını ekler. İşletme kapsamı, rol, parsel sahipliği ve geometri sunucuda denetlenir. Kuruluş kilidi paralel onayların aynı kaynaklara çakışan kayıt oluşturmasını engeller. İstek anahtarı ve içerik özeti tekrar gönderimi ayırır. Revizyon kontrolü onay ve düzenleme için zorunludur. Eski gözlem içerikleri alternatif olay olarak korunur. Şifreli yedek sürümü 0033, önceki 0032 formatını okuyabilir.

Saha takviminin önceki görevleri kendi bölümünde erişilebilir. 8. aşamadaki 3D harita kaynağı ve Google 3D ayarları aynı kaldı.

## Yerel testler

- Planlama birim testleri ıslak günün taşınmasını, kapasite sınırını, bağımlılığı, bilinmeyen veri ve eski geometriyi kapsar.
- Discovery bütünleşme testi gerçek kayıt API’siyle koordinat ve kaynak kapsamını, yabancı işletme erişimini, saha gözleminin Tarla Zekâsı’na dönüşünü ve şifreli yedekten geri yüklemeyi kapsar.
- Masaüstü ve mobil kabul iki parselde ortak ekip ve set çakışmasını, alternatif saati, drone hazırlık ekranını, çevrimdışı fotoğraf ve ölçüm eşitlemesini, çakışan gözlemin korunmasını, Filiz kanıtını ve maliyet farkını kapsar.


### Teslim durumu

Tip denetimi, web derlemesi, ticari derleme ve Windows paketi tamamlandı. Genel sunucu paketinde 113 test geçti. Ticari koşuda 196 test geçti ve eski yedek ekini taklit eden bir test yeni tabloları hariç tutmadığı için durdu. Test verisi 0014 şemasıyla uyumlu hale getirildi ve altı su pilotu testi yeniden geçti. Discovery bütünleşmesi ve planlama testleri de geçti. Son tarayıcı ve Windows koşusunda 5 kabul testi geçti. Windows testi mobilde kapsam dışı olduğu için atlandı.

Yerel yazılım kabulüyle 10. aşamaya geçilebilir. Gerçek DJI/MAVLink cihaz kabulü, gerçek bakım ve telemetri verisi, canlı dil modeli ve uzun dönemli operasyon sonuçları saha doğrulaması olarak açık. İş planındaki yeniden değerlendirme kullanıcı tarafından başlatılır. Örnek ekran görüntüleri `outputs/phase9` dizinindedir. 8. aşamadaki Google 3D dönüş notu kendi teslim belgesinde duruyor.
