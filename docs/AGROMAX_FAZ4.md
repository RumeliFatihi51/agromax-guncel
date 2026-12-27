# Faz 4 ve Windows dağıtımı

- 0085 migration, mevcut tabloları ve eski inline dosyaları korur. Ticaret işlemlerinde organizasyon, sözleşme/oda tarafı, açık ilan ve ilgili lot kapsamı kullanılır. Hakem erişimi üyelik, finans rolü ve uyuşmazlık koşuluyla sınırlandırılır. İşlem kilitleri lot, sözleşme, oda ve işletme bazındadır. Öğrenen moderasyonun tek model kaydı ve görsel kopya kontrolü ortak bir kaynak olduğu için kendi dar kilidini kullanır.
- Yeni kantar/laboratuvar/görsel dosyaları 400.000 base64 karakter sınırıyla kabul edilir, SHA-256 ile kontrol edilir ve özel nesne deposunda saklanır. Eski belgeler okunabilir. Şifreli veritabanı yedeği yeni belgeleri de doğrulayıp içine alır.
- Yerel dosya deposu varsayılandır. Uzak depolama için `AGROMAX_TRADE_DOCUMENT_STORAGE=remote` ile `AGROMAX_SUPABASE_BUCKET`, `AGROMAX_SUPABASE_S3_ENDPOINT`, `AGROMAX_SUPABASE_S3_REGION`, `AGROMAX_SUPABASE_S3_KEY_ID`, `AGROMAX_SUPABASE_S3_SECRET` ayarlanır. Vercel ortamında uzak depo yapılandırması gerekir. Eksik kimlik bilgileri açık erişim hatası üretir.
- Bölgesel profil motoru kayıtlı ürün kataloğu ve kaynaklı gelişim takvimini kabul eder. Mevcut Trakya su pilotunun doğrulanmış kapsamı kışlık buğdaydır. Başka ürün için uyumlu kaynaklı su pilotu yoksa kayıt reddedilir; farklı ürünler tek kümede birleştirilmez.

## Windows

Taşınabilir ZIP paketinin tamamını çıkar ve **AgroMax OS.exe** dosyasını aç. Paket Node, uygulama sunucusu, PostgreSQL uyumlu yerel veri katmanı, çalışma alanı, drone kabuğu, örnek veri, migration ve uçuş prova çalışma zamanını içerir. Kullanıcı verileri Windows kullanıcı profili altında saklanır.

Canlı sağlayıcılar kendi yetkili hesaplarından alınan yapılandırmaya ihtiyaç duyar. Gemini için kullanıcı ortamında `AGROMAX_FILIZ_ENABLED=true`, `AGROMAX_FILIZ_PROVIDER=gemini`, `AGROMAX_FILIZ_MODEL` ve `GOOGLE_GENERATIVE_AI_API_KEY`; Sentinel için `SENTINEL_PROVIDER`, `SENTINEL_CLIENT_ID`, `SENTINEL_CLIENT_SECRET` ayarlanabilir. Bunlar uygulama yeniden açıldığında sunucuya aktarılır. Harita sağlayıcısının istemciye açık tokenı kendi erişim kapsamına tabidir. Gerçek donanım, internet, servis kotası ve dış model erişimi ayrıca gereklidir.

Görüntü ML işçisi, kullanıcı profilindeki AgroMax/Goruntu-Pilotu Python ortamı ve lisanslı model ağırlıkları bulunursa çalışır. Yeni bir bilgisayarda bu bağımlılıklar hazırlanmalıdır. Yerel kural ve fizik tabanlı işlemler çalışır. Özel anahtarlar, gerçek işletme verisi ve kullanıcı oturumları herkese açık dağıtıma dahil edilmez.
