# Bölüm 5A · B2B Ticaret Merkezi

Windows’ta üst şeritte Saha / Drone Kontrol yanındaki **B2B Ticaret Merkezi** düğmesini kullan. Web arayüzünde **Çalışma Alanları → B2B Ticaret Merkezi** veya **Saha → B2B Ticaret** yolunu kullan. Ekranda Kurum ve KYB, Tarla Pasaportu, Yetkiler ve çift onay, Güvenlik ve moderasyon ve Denetim izi bulunur.

## Kurum ve doğrulama

Üretici, kooperatif/birlik, alıcı, girdi tedarikçisi, lojistik/hizmet sağlayıcı ve bağımsız eksper/denetçi ticari rollerdir. Bir kuruluş birden fazla rol seçebilir. Kurumun doğrulanması için AgroMax e-posta doğrulaması, SMS doğrulaması ve Vergi No, MERSİS veya ÇKS kanıtlarından biri geçerli olmalıdır. Sonuçlar 90 gün sonra yenilenir. Telefon isteği 10 dakika içinde ve en fazla beş denemeyle doğrulanabilir. Durumlar bekliyor, doğrulandı, reddedildi ve süresi doldu olarak gösterilir. Kayıtlar kişisel numaranın son dört hanesini ve sağlayıcının opak fişini tutar.

Ticari puan işlem sayısı (20), zamanında teslim (35), kalite sapması (25) ve itiraz oranından (20) hesaplanır. 10 doğrulanmış işlemde işlem sayısı bileşeni tam puana ulaşır. Kalite bileşeni ortalama sapma yüzdesi başına dört yüzde puanı düşer ve sıfırda sınırlandırılır. Onaylı işlemin iki tarafı aynı teslim belgesi özetine ve metriklere ayrı ayrı 2FA ile beyan verir. Bağımsız moderatör eşleşen beyanı kapattığında işlem puana katılır. Boş geçmişte “Henüz işlem yok” gösterilir. Bu puan ticari işlem geçmişini özetler.

### Harici sağlayıcı sözleşmesi

- `AGROMAX_TRADE_VERIFY_URL` HTTPS doğrulama hizmetini gösterir. `AGROMAX_TRADE_VERIFY_TOKEN` sadece sunucuda Bearer yetkilendirmesi için tutulur. Dış servis engelli veya ayarsızken durum beklemede kalır.
- Başlatma gövdesi `{schema:"agromax-kyb-v1", action:"start", kind:"phone"|"tax"|"mersis"|"cks", subject, value}` alanlarını taşır. `subject` AgroMax işletme kimliğidir. Sağlayıcının bu işletmeye bağlı başvuruyu ve kontrolleri saklaması gerekir.
- SMS başlangıcında `{state:"pending", provider, challenge}` döner. Doğrulama gövdesi `{schema, action:"confirm", kind, subject, challenge, code}` biçimindedir. Belgeler için `code` isteğe bağlıdır. SMS bağlayıcısı challenge'ı işletmeye ve numaraya bağlar, doğrulanan kodu kendi tarafında tek kullanımlık tüketir. Yeniden başlatma önceki challenge'ı iptal eder. İstek gecikmesi, kötüye kullanım önleme ve kaynağa erişim sağlayıcının sorumluluğundadır.
- Geçerli durumlar `pending`, `verified`, `rejected`. `verified` yanıtı sağlayıcının benzersiz opak `receipt` değerini gerektirir. Yanıtta kişisel numaralar, SMS kodu veya belge bulunmaz. Ağ zaman aşımında kaydedilmiş durum korunur.
- E-posta AgroMax hesap doğrulamasına bağlıdır. Posta gönderimi için kurulu `AGROMAX_RESEND_API_KEY` ve `AGROMAX_MAIL_FROM` kullanılır. `AGROMAX_TRADE_REVIEWERS` ayrı denetlenen moderatör hesap kimliklerini virgülle ayırır. Ticaret ayarları Windows başlatıcısının sunucu sürecine aktarılabilir.
- Bu teslim resmi MERSİS/ÇKS/e-Devlet hizmeti için erişim yetkisi içermez. Onaylı sağlayıcı ayarlandığında gerçek işlem kabulü ayrı yürütülür. [Ticaret Bakanlığı MERSİS](https://www.ticaret.gov.tr/ic-ticaret/ticaret-sicili/merkezi-sicil-kayit-sistemi-mersis)

## Paylaşım ve denetim

Görünürlük varsayılan olarak kapalıdır. Açık URL ürün, kaba bölge, varsa güncel gelişim evresi, uydu bitki göstergesi, su stresi ve kayıtlarla desteklenen rozetleri sunar. Alıcı düzeyi doğrulanmış kuruluş, kurumsal erişim rolü, süreli işletme izni ve geçerli sınır sürümü gerektirir. Bu düzeyde kayıtlı hasat tahmini, 2C toplulaştırılmış MRV ve hasat kayıtları erişilebilir. NDA düzeyi, alıcı tarafından aynı belge özetinin 2FA ile kabulünü ister. Bu düzeyde sınır, ölçümler, geçerli 3.3 paketi ve uygulamalar açılır. Paylaşımı kapatmak veya sınır değişikliği mevcut erişimi düşürür. Erişimin olduğu sırada indirilmiş çevrimdışı kopyalar geri çekilemez.

Rozetler eşleşen ölçüm ve su modeli, nitelikli güncel Copernicus/Sentinel Hub gözlemi, onaylı gerçekleşme ile saha teyidi veya doğrulanan 2C MRV kaydından türetilir. SHA-256 özeti, görüntülenen rozet kaydına ve kaynak kanıt taahhüdüne bağlanır. İndirilen rozet güncel paylaşımda aynı özet aranarak kontrol edilir. Rozet üretimi kaynak koşullarına bağlıdır ve görünümün hesaplanmasıyla değişiklik denetim zincirine alınır. Rozet ticari ya da resmî bir sertifika yerine kullanılmaz.

Alım, satış, ziraat ve finans rolleri AgroMax üyeliği üzerinde tanımlanır. İşletme sahibi rol ve ₺ eşiği değişikliğini TOTP ile onaylar. Eşiğe ulaşan işlemi ayrı bir finans kullanıcısı aynı karar özeti üzerinden inceler. TOTP sırları sunucu anahtarıyla şifrelenir. Aynı kod adımı yeniden kullanılamaz. Eski veri dizinine geçişte 0063 ve 0064 migration’ları uygulanır. Şifreli yedek ticaret kayıtlarını da taşır. TOTP geri yüklemesinde orijinal sunucu anahtarının güvenli saklanması gerekir. Denetim, eklemeli SHA-256 zinciridir ve veritabanı tetikleyicisi olağan güncelleme/silme komutlarını engeller. Ekran son 100 kaydı doğrular ve dışa aktarır.

## İlan güvenliği

5A kabul uç noktası ilan veya teklifi ön inceleme kaydına dönüştürür. Fiyatlar ürün bazında standart birim ve para birimiyle karşılaştırılır. Yeni veya doğrulanmamış kuruluşlar günde üç ilan ve beş teklif işleyebilir. SHA-256 tam kopyaları, algısal benzerlik son 180 günün en yeni 5.000 görsel kaydını tarar. Son 30 gün içinde moderatörün girdiği referans fiyatının yarısından düşük fiyatlar ve erken iletişimde bulunan IBAN, telefon ya da harici link incelemeye girer. Sonuç bir güvenlik uyarısıdır. İlan sahibine ait kullanıcı engeli, kuruluş engeli, platform kara listesi ve şikâyetler ayrı akışlardır. Asıl ilan yayımlama ve işlemin taraflar arasında yürütülmesi 5B/5C ile genişletilir.

## Yerel ve sunucu işletimi

Windows paketi loopback adresini kullanır. Başka işletmenin veya anonim ziyaretçinin bağlantıyı kendi cihazından açması için ortak ticari sunucu ve HTTPS erişimi gerekir. Masaüstünde açılan bir dış doğrulama bağlantısı tek başına çevrimiçi pazaryeri oluşturmaz. Denetim zincirinin kuruluş dışı, ayrı bir saklama hizmetine sabitlenmesi bu teslimin parçası değildir.

## Kabul sonuçları

- Tip kontrolü ve iki üretim derlemesi geçti.
- 115 sunucu ve 256 ticari test geçti. Ticari koşuda atlanan iki PostgreSQL işçi testi ayrı yerel PostgreSQL çalıştırmasında geçti.
- 5A, yerel PostgreSQL üzerinde anonim/alıcı/NDA kademeleri, 2FA tekrar reddi, sahte kanıt reddi, fiyat ve görsel uyarıları, eşzamanlı çift onay, veritabanı rolleriyle işletme izolasyonu, şikâyet sonrası yeniden inceleme ve şifreli geri yükleme senaryolarını geçti.
- 1440 px, 390 px ve güncel Windows WebEngine çalışma alanı testleri geçti.
- Görüntü ML eğitim, kuyruk toparlanması, onay ve geri alma kontrolü geçti. DINOv2-Large ve önceki nesne dedektörü sentetik duman testleri geçti.
- Canlı SMS, MERSİS ve ÇKS/e-Devlet başvurusu için işletme tarafından yetkilendirilmiş sağlayıcı bağlantısı ve gerçek işlem kabulü bekleniyor.
