# Bölüm 5B · Pazar ve sözleşmeler

Windows’ta üst şeritte **B2B Ticaret Merkezi → Pazar ve sözleşmeler**. Web çalışma alanında **Çalışma Alanları → B2B Ticaret Merkezi → Pazar ve sözleşmeler**.

## Katalog ve ilanlar

285 ürün ve hizmet 11 ana kategoriye ve alt kategorilere ayrılır. Her ürünün birimi ve sayısal kalite alanları kayıtlıdır. Yetkili moderatör, TOTP ile ürün ekleyebilir, düzenleyebilir ve katalogdan kaldırabilir. İlk liste boşsa kendi işletmenle yeni bir lot oluşturabilir veya filtreleri değiştirebilirsin. Filtreler ürün/başlık, kategori, bölge/il, fiyat, miktar, hasat tarihi, kalite, 5A Tarla Pasaportu rozeti, kurum doğrulaması ve ticaret türünü kapsar. Pasaport rozetleri güncel kanıttan hesaplanır. Organik belge alanı beyan olarak görünür. Emanet ödeme filtresi yalnızca etkin emanetli kayıtları getirir. Bu pakette ödeme sağlayıcısı bağlı değildir.

Her yeni ilan ve teklif 5A günlük işlem sınırını, görsel tekrar kontrolünü, fiyat referansını, erken iletişim taramasını ve kara listeyi kullanır. Fiyat kaynağı 5A moderatörünün eklediği geçerli ürün ailesi referansıdır. İncelemedeki kayıt, moderatör bırakana kadar işlem doğurmaz. Kurum doğrulaması ve ticari roller yayın/işlem için kontrol edilir. İlgili parasal işlem 5A’daki ikinci onayı bekler. İkinci onay **Yetkiler ve çift onay** bölümündedir.

## İşlem kuralları

- **Spot.** Onaylı lot için alıcı anında alım yapabilir, kendi fiyatını iletebilir veya satıcının ürettiği karşı teklifi kabul edebilir. Stok düşüşü ve sözleşme taslağı tek veritabanı işleminde oluşur.
- **Açık artırma.** Başlangıç fiyatı, artış adımı, görünür/gizli rezerv ve kurum içi yetki tavanı vardır. Son iki dakikada kabul edilen yeni lider teklif kalan süreyi iki dakikaya çıkarır. Toplam uzatma ilk kapanıştan itibaren 30 dakika ile sınırlıdır. En yüksek teklif geçildiğinde bildirim pazarda görünür. Kapanış işçisi rezerv karşılanmışsa tek taslak üretir. Onay bekleyen teklif, geçerli lider sayılmaz.
- **Vadeli hasat.** Güncel parsel sınırına bağlı yayınlanmış pasaport ve yeniden doğrulanan 2C ya da 3.3 kaydı kullanılır. Ayrılan miktar tahminin alt sınırını aşamaz. Her kalite baremi baz değeri, yön, adım, baz puan ve azami adım içerir. Kısmi teslimatta ölçümler üzerinden toplam prim/iskonto hesaplanır. Toplam değişim ±%50 ile sınırlıdır. Alıcı her teslimi ayrı onaylar.
- **Ters ihale.** Açık veya kapalı zarf. Geçerli kalite ve mesafe kısıtları uygulanır. Sıralamada fiyat 55, mesafe 20, kalite 15 ve 5A güven puanı 10 ağırlığındadır. Eski veya eksik kalite bilgisi uydurulmaz. Alıcı uygun teklifi seçerek işlem yetkisine gönderir.
- **Kooperatif havuzu.** İki veya daha fazla üreticinin güvenlikten ve kurum onayından geçmiş spot lotları aynı ürün ve kalite sınıfıyla bağlanır. Kaynak lot ikinci kez ayrılamaz. Satış stoğu ve sözleşme ortak havuzdan yürür. Gelir ve kısmi teslimat mali tutarları miktar payına göre kuruş bazında dağıtılır.
- **2A tedarik.** Miktarı ve birimi bulunan güncel TL bazlı besleme reçetesi, 2A plan ekranından doğrudan RFQ formuna taşınabilir. AgroMax mevcut 2A bitki koruma kayıtlarında sayısal ürün miktarı bulunmadığında bunu çıkarmaz. Eşleşen ihale ve alıcı tarafından kabul edilmiş teslimat, 2C parsel geneli raporunda ayrı bir gerçekleşen satın alma maliyeti kalemi olarak görünür. Su ve emisyon değerlerine yapay girdi eklenmez.
- **Kapasite.** İHA, traktör, depo, silo, biçerdöver ve nakliye saatleri 4.3 rezervasyon kayıtlarına dayanır. İHA ve traktör 4.2’deki etkin araca, diğer fiziksel kaynaklar işletmenin benzersiz kaynak kaydına bağlanır. Rezervasyon tarih ve miktar çakışmalarında 4.3 aynı kilidi kullanır. Dönüm veya kilometre, toplam hizmet miktarı beyanından fiyatlandırılır. Rezervasyon motoru taşıma mesafesi veya işlenen dönüm için telemetri ölçümü yapmaz.

İşlem çıktısı uygulama içi sözleşme taslağıdır. Canlı para hareketi, emanet hizmeti ve dış imza bu aşamaya dahil değildir. İşlem fiyatları bu pakette TL üzerinden kaydedilir.

## Doğrulama

115 sunucu ve 258 ticari test geçti. Ticari koşuda atlanan iki PostgreSQL işçi testi ayrı veritabanında geçti. Son paketteki 5B testleri eşzamanlı teklif, kapanış tekrarı, gizli zarf, kısmi teslim, pay dağıtımı, reçete maliyeti ve kapasite çakışmasını doğruladı. 1440 px, 390 px ve Windows üst şeridi dahil beş tarayıcı ve Windows kontrolü geçti. Mevcut görüntü eğitimi, işçi toparlanması, onay ve geri alma ile DINOv2-Large ve önceki nesne dedektörü sentetik duman testleri geçti.
