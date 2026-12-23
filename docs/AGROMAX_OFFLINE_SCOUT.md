# AgroMax · Bölüm 2D İnternetsiz Saha Modu

**Saha → İnternetsiz Saha paketlerini aç** üzerinden parseli seçip **Saha paketini indir** düğmesini kullan. İndirme sırasında bağlantı ve yetkili oturum gerekir. Birden fazla parsel cihazda ayrı tutulur. Paket açıldığında kayıtlı sınır, saha notları, görevler ve indirilebilen son fotoğraflar internet olmadan görülebilir. Harita, kayıtlı parsel geometrisini ve saha noktalarını cihazda çizer. Konumu haritadan seçebilir, koordinat girebilir veya cihaz konumunu kullanabilirsin.

Yeni gözlem, görev veya sensör ölçümünü **Bu cihazda kaydet** ile gönderim kuyruğuna al. Ölçüm için cihaz adı, tarih, değer ve konum zorunludur. Toprak nemi ve sıcaklığı ölçümünde derinlik kaydedilir. Fotoğraf, çekim metadatasını taşımayan sınırlı boyutta JPEG'e dönüştürülür. Görevler eşitleme sonrası Saha takvimine, gözlemler ve ölçümler parselin mevcut gözlem kayıtlarına girer. Orijinal sınır sürümü, kabul edilen sınır sürümü ve fotoğraf saha kaydının kaynak izi olarak korunur.

## Eşitleme ve çakışma

- Yerel paket ve kuyruk IndexedDB'de, uygulama kabuğu Service Worker önbelleğinde tutulur. Her işlem benzersiz kimlik taşır. Sunucu kabulü ile saha kaydı ve fotoğraf aynı veritabanı işleminde yazılır. Yanıt kaybolursa tekrar gönderim önceki kimliği döndürür. Farklı içerikle aynı işlem kimliği reddedilir.
- Saha ekranı veya AgroMax açıkken bağlantının geri gelmesi eşitlemeyi tetikler. Sunucu henüz erişilemiyorsa kuyruk saklanır ve açık ekran düzenli aralıkla yeniden dener. Cihaz veya uygulama kapalıyken bekleyen kayıtlar bir sonraki açılışta ilerler.
- Sınır veya parsel sürümü değişirse ilgili kayıt bekler. Kullanıcı yeni sınırı haritada inceler ve onay verirse sunucu noktayı tekrar denetler. Sınır dışında kalan ölçüm güncel parsele yazılmaz. Diğer kayıtların eşitlenmesi devam eder. Bekleyen kayıtlar yerel kurtarma JSON'u olarak indirilebilir.
- Erişim oturum ve işletme üzerinden tekrar doğrulanır. İşletme değişiminde veya çıkışta etkin paket kapanır. İndirilen paket ve bekleyen kayıtlar cihazın tarayıcı profiline aittir. Paketler, bekleyen kayıtlar eşitlendikten sonra aynı işletmenin paket ekranında kaldırılabilir.
- Her pakette son 60 çalışma kaydı, 50 parsel gözlemi, 40 görev, 30 değerlendirme notu ve en fazla 12 indirilebilir JPEG saklanır. Parsel haritası, yüklü vektör sınırını kullanır. Uydu altlıkları çevrimdışı pakete dahil değildir. Her parselin 100 bekleyen satırlık cihaz kuyruğu bulunur.
- `0055_scout_offline.sql` tekrar gönderim fişlerini ve fotoğrafları özel işletme şemasında saklar. Fotoğraf indirmede parsel ve işletme erişimi tekrar denetlenir. Yeni saha tablosu şifreli ticari yedeğin kapsamına eklendi.

## Yerel kabul

- Tip kontrolü, 115 sunucu testi, 6 ilgili uygulama/API regresyonu ve saha fotoğrafını da içeren şifreli yedek dönüşü geçti.
- Nihai Windows paketinin sunucusunda 6 masaüstü/mobil tarayıcı testi geçti. Saha paketi ve fotoğraf ağ kapalıyken yeniden açıldı. Gözlem, görev ve sıfır değerli ölçüm kuyrukta kaldı. Sürüm çatışması yeniden incelendi ve sunucu yanıtı kaybolduğunda tekrar gönderim mükerrer oluşturmadı. Başka işletmenin fotoğraf ve kayıt erişimi reddedildi. Önceki çevrimdışı not ve 2C akışları da geçti.
- Qt WebEngine içinde saha paketi hazırlama ekranı ve çevrimdışı kayıt kabuğu açıldı. Yerel paket `outputs/AgroMax-OS-Bolum-2D-Son` dizinindedir. Test çıktıları `data/scout-*` altında.
