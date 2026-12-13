# AgroMax OS · Ortak parsel hafızası ve çevrimdışı saha

## Akış

- **Tarlalar → Arazi hafızası** kayıt defteri uydu analizlerini, NASA POWER tarih arşivi özetlerini, saha notlarını, sensör ve laboratuvar ölçümlerini, mevcut drone plan/simülasyon kayıtlarını ve müdahaleleri aynı parsel altında gösterir. Sezon seçimi ekim ve hasat tarihlerine göre filtreler. Açık sezon, biliniyorsa sonraki ekim tarihinde kesilir. Kullanıcı eski işletme kayıtlarını sayfayla getirir.
- Yeni işletme kayıtları yazıldıkları parsel sürümünü ve geometri özetini saklar. Eski kayıtta özet bulunmuyorsa «Sınır sürümü kaydedilmemiş» görünür. Uzamsal karşılaştırma araçları kendi kayıtlı geometri kontrollerini sürdürür.
- **İşletme → Çevrimdışı erişim** yazma yetkili oturumda bu cihaz için bir parselin özetini ve isteğe bağlı açık görevlerini saklar. Çevrimdışı sayfa yalnızca statik kabuktan ve seçilmiş yerel özetten oluşur. API yanıtları Service Worker önbelleğine alınmaz.
- Bağlantı geri geldiğinde kaydedilmiş notlar yetkili oturumla eşitlenir. Açık formda yazılmakta olan not korunur. Parsel değişmişse iki sürümün bilgisi gösterilir ve onay alınır. Sunucu her aktarımda işletme, parsel, izin ve sürümü denetler. Tekrar gönderim aynı taslağı çoğaltmaz. Oturum kapanışında cihazdaki kopya temizlenir.
- Aynı işletmedeki ikinci istemci, kendi oturumuyla kayıtları alır. Ekran odaklandığında ve açıkken yaklaşık 30 saniyede bir yenileme yapılır. Aynı tarayıcıdaki sekmeler ayrıca değişim mesajı alır.

## Kabul kapsamı

Uçtan uca test izole PostgreSQL, aynı işletme kimliği ve iki ayrı tarayıcı bağlamında çalışır. Masaüstü ve mobil profillerde bağlantı dönüşü, tek kayıt olarak aktarım, sezon ve kaynak filtreleme, önceki sayfanın imleci, yabancı parsel erişimi ve eski parsel sürümünün onayla eşitlenmesi doğrulanır. Windows uygulamasının web yüzeyi aynı Arazi Hafızası kodunu kullanır. Fiziksel telefon–Windows eşitlemesi ve gerçek sağlayıcılarla yeni saha verisi ayrıca doğrulanır. Çevrimdışı sürüm cihaz başına bir seçili parsel, en fazla 20 görev ve 20 taslak saklar. Ham rasterlar ve fiziksel araç telemetrisi çevrimdışı pakete dahil değildir. Yerel misafir örneği işletme eşitleme yetkisine sahip değildir.

SITL uçuş kaydını otomatik bağlama Aşama 1’in açık kabul maddesidir. Aşama 2 var olan plan ve simülasyon kayıtlarını gösterir. Çalışma yerel dalda doğrulanır.
