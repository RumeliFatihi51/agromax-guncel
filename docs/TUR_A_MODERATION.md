# Tur A · Moderasyon ve arka plan kabul notu

## Gerçek moderatör verisi bekleniyor

Yazılım testleri gerçek ticaret başarısını ölçmez. Yerel Türkçe niyet örnekleri elle hazırlanmıştır. Kelime, sözcük parçası ve ikili sözcük benzerliği, ticari kavramlar ve aynı odada aynı kişinin son 20 dakikadaki en fazla üç mesajı değerlendirilir. Benzerlik yüzdesi ihlal olasılığı değildir. Eğitim ve tahmin için mesajlar harici modele gönderilmez.

Gerçek kullanımda aşağıdaki örneklerin bağımsız moderatörlerce etiketlenmesi gerekir.

- Ödeme güvenliği uyarısı ile ödeme yönlendirmesi, dolandırıcılık şikâyeti ile tehdit, gerçek sertifika sorusu ile sahte beyan arasındaki zor ayrımlar.
- Olağan yüksek fiyat, nakliye ve kalite primi ile koordineli teklif davranışı. Sadece fiyat sapması kötü niyeti kanıtlamaz.
- Yazım hataları, bölgesel ağızlar, kısa ve bölünmüş mesajlar, ekler, farklı ürün ve işletme türleri.
- İtiraz sonrası düzeltilen kararlar, masum ilan ve moderasyon kuyruğuna hiç düşmeyen ilanlardan izinli bağımsız örneklem.

Mevcut otomatik öğrenme incelemeye alınmış metinlerin kabul veya ret sonucunu kullanır. İçerik kararıyla birlikte uygulanan kısıtlama ve kara liste ret etiketidir. Tek başına kurum engelleme içerik etiketi sayılmaz. Aday 20 metinden başlayarak her beş etikette denenir. Normalleştirilmiş aynı metinler ayıklanır. İşletme bazında ayrılan eğitim ve kontrol gruplarında en az 16 ve 4 ayrı örnek ile her iki sınıf gerekir. Bu eşikler teknik pilot içindir. Tekrar kullanılan kontrol grubuna ek olarak sonraki dönemden tamamen ayrılmış bir saha testi tutulmalıdır.

Yayın öncesi her ihlal türü için yanlış gizleme, kaçırma, hassasiyet, geri çağırma ve itiraz sonrası değişim oranları ölçülmeli. Kabul eşikleri sonuçlara bakılmadan belirlenmeli. Moderatör onayı ve ikinci faktör olmadan yayın yapılmaz. Otomatik hesap banı yoktur. Metin incelemesi ruhsat veya sertifika sicili doğrulaması yapmaz. Gizli mesajın eki ve resmi teklifi serbest bırakılınca ayrıca gönderilmelidir.

## Windows çalışma biçimi

AgroMax OS açıldığında yerel sunucu ve tarama başlar. Pencere kapandıktan sonra tepsi simgesi üzerinden devam eder. Aynı kısayol pencereyi tekrar açar. Tepsi menüsündeki durdur ve çık seçeneği arka planı da sonlandırır. Bilgisayar kapalıyken veya oturum kapatıldığında çalışma garantisi yoktur. Windows açılışına otomatik başlatma eklenmedi.

İlk tarama yaklaşık beş saniye sonra başlar. Her turun bitiminden bir dakika sonra yeni tur başlar. Yüksek parsel sayısında tur süresi uzar. Ekran iki dakikada bir ve yeniden açıldığında güncellenir. Aynı risk seviyesinde devam eden bulgu ikinci kez kaydedilmez. Güncel yetki ve rıza gerektiren bölgesel bulgular ile pazar içerikleri geçmişe yazılmaz. Geçmişte saklanan alanlar yerel konu, öncelik, zaman ve parsel sürümüdür. Geometri değişince önceki sürüm ekranda gösterilmez. Son 24 saat için parsel başına en fazla on değişim listelenir. Geçerli parsellerde yedi günden eski olaylar taramada temizlenir.

Sınırlar arasında kısa süreli olayların taramalar arasında kaybolabilmesi, açık oturum gereksinimi, tek makinede kaynak tüketimi ve yalnızca ilk spot ilan sayfasının kıyaslanması bulunur. Bu sürüm donanım komutu yürütmez.

## Yerel kabul kaydı

- Sunucu 115 geçti. Ticari ikinci tam koşu 286 geçti, iki PostgreSQL testi ayrı çalıştırıldı ve geçti. SQL 0079 ve 0080 temiz PostgreSQL 17.12 üzerinde uygulandı. Yeni ölçüm, tekrar tarama, tek geçmiş kaydı ve işletme ayrımı sınandı.
- Masaüstünde pencere kapandıktan sonra aynı hizmet iki ek tur çalıştı. 123 kapsam içi parsel ve 30 atlanan misafir kaydı gözlendi. Aynı kısayoldan yeniden açılışta ikinci hizmet başlatılmadı.
- 184 tarayıcı senaryosunun ilk koşusunda 107 başarılı, 13 başarısız, 64 atlama görüldü. İlk başarısızlıkların her biri sonradan ayrı koşularda geçti. Tek bir hatasız tam tarayıcı koşusu iddia edilmiyor. Bağımsız denemelerde bölgesel örnek veri ve görüntü özelliği gerektiğinde açıldı. Eski hesap ekranı yönlendirmesi ve kayıt düğmesi beklentisi güncellendi. 360–390 piksel menü, parsel çizim yakınlaştırması ve mobil 3D kart çakışması düzeltildi.
- Görüntü ML pilotu sentetik veride yeniden eğitim, tahmin, onay ve geri alma döngüsünü geçti. Moderasyon doğruluğu için saha kanıtı olarak kullanılamaz.
