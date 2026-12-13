# AgroMax OS · Bölge hafızası ve model denetimi

Yeni çalışma Tarla Zekâsı’nın mevcut su ve uydu pilotuna bağlanır. Saha dosyaları ve model seçimleri aynı işletme, parsel, sınır ve sezon kayıtlarını kullanır.

## Bölge hafızası

Parsel içi değişim panelindeki **Bölgenin geçmişi ve kontrol önceliği** bölümü, son 90 güne ve en fazla 20 ayrı tarihe bakar. Aynı sağlayıcı, yöntem ve çözünürlükteki aday alanları gerçek grid ayak izlerinin örtüşmesine göre eşleştirir. Bölge ikiye ayrılırsa veya birkaç aday birleştirilirse ilişki belirsiz olarak görünür. Eski gridin kapsamı kaydedilmemişse ya da liste kesildiyse sistem boş alanı olumlu sonuç saymaz.

**Kayıtlı uydu geçmişini tara**, mevcut analiz arşivindeki uygun Sentinel‑2 tarihlerini aynı kuyruk üzerinden işler. Her istek en fazla altı iş açabilir ve parselde aynı sayıda bekleyen iş bulunabilir. Arşiv hesapları günlük uyarı ve saha geri bildirimi üretmez.

Eşli saha ölçümü mevcut bölgede bir farkı desteklerse veya sonuçlar çelişirse saha kontrolü önceliği değişebilir. Daha önce işaretlenen bir bölgede, geçerli alan en az %80 ve iki referansa göre NDVI yükselişinin kapsaması en az %50 olduğunda iyileşen uydu sinyali ayrı görünür. İyileşme sinyali bir müdahalenin etkisini ölçmek için tek başına kullanılamaz.

## Toplu saha veri kabulü

**Tarla karar pilotu → Saha verilerini toplu kontrol et** üzerinden beş Terra Brain veri türü kullanılabilir. Dosya ve satır hatalarını, hava serisindeki boşlukları, kayıtlı sıfır sulamayı, eksik kök katmanlarını ve hava dosyasının desteklediği ufukları kaydetmeden önce gösterir. İçe aktarım aynı dosya özeti ve güncel geometriyle onaylanır. Geçerli ancak eksik bir paket ölçüm hafızasına eklenebilir. Tam fiziksel su dengesi için gerekli kaynaklar pilotun kendi kabul kontrolünden geçer.

Kuyruk tüm paketi bir işlemde yayımlar. Tekrar gönderilen özdeş paket aynı işi açar. Parsel sınırı işlem sırasında değişirse iş ve veri sürümleri yayımlanmaz.

Tarihli tarla durumunda **O gün bilinen verilerle yeniden hesapla**, seçilen kesime kadar arşivlenmiş kaynakları bugünkü yöntemle hesaplar. Kaydın açıldığı tarihte yayımlanan öneri ve bugünkü yeniden hesap, ayrı sonuçlar olarak görünür. Saklanan hava tahminine bağlı yağış ve sulama senaryoları aynı başlangıç suyuyla karşılaştırılır. Günlük su açığı, sulama, yağış ve bütçe sonuçları ekrandan incelenebilir.

## Gölge model seçimi

**Su modeli sürümleri ve geri dönüş** yöneticiye sınamayı geçen adayları, karar geçmişini ve seçilen adayın ölçülen hatasını gösterir. Gölge aday değişikliği, önceki sürüme dönüş ve duraklatma gerekçeyle sürümlenir. Performans raporu yalnızca tahmin yapılırken kayda geçmiş aday değerlerini aynı saha ölçümleriyle kıyaslar. Çiftçiye giden ana öneri mevcut yöntemle çalışır.

Operasyon için yerel hedefe `0016_learning_shadow_registry` dahil migration’ları uygula. Yeni veriyi mevcut Terra Brain işçisi yayımlar. Pilot API ve işçi ayarları için [su pilotu kurulumunu](AGROMAX_OS_WATER_PILOT.md) kullan. Araştırma yayını ve gerçek saha performansı için ayrı kabul gerekir.

## Bağımsız bölge modeli

Örtü ölçümü, raster sonucu yayımlandıktan sonra yapılan eşli saha ziyaretinden alınır. Aday yalnızca aynı uydu ve ölçüm protokolündeki benzer bölgeleri kullanır. Ayrılmış tarlalar, coğrafi bloklar ve 2 km tampon eğitimden çıkarılır. Yönetici raporunda kapsama oranı, dengeli hata, yanlış alarm ve kaçırılan olay birlikte görünür. Yetersiz saha kaydı bulunan durumda aday incelemeye açılmaz.
