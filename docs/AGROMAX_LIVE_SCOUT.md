# Bölüm 3.2 · Canlı Keşif ve Müdahale Provası

**Çalışma Alanları → Canlı Keşif ve Müdahale Provası** oturumu işletme, parsel ve parsel sınırı sürümüyle ilişkilendirir.

## Operatör akışı

1. Parsel seçip bir **Simülasyon** veya **Saha gözlemi** oturumu aç. Simülasyonun altı adımı, yüksek ve düşük güvenli bulguları, bağlantı kaybı ve geri gelişini, düşük bataryayı, sınır ihlalini ve yeniden incelemeyi kapsar.
2. Saha modunda yerel telemetri ve kamera bölümünden alınan sinyalleri izle. Tarayıcı destekliyorsa mevcut salt okunur seri bağlantı bileşeni telemetri kaydeder. Kameradaki önizleme ve coğrafi referanslı ML girdisi ayrı akışlardır.
3. Görüntü ML Merkezi'nde ilgili görevi çalıştır. Yerel işçinin tamamladığı geçerli analizleri elle içe al veya açık oturumda **Yeni ML bulgularını bu oturumda izle** seçeneğini aç. Olay, parsel sınırı, kaynak iş kimliği, model sürümü ve sonuç dosyası özetiyle denetlenir. Modelin bölgeye özgü puanı bulunmuyorsa inceleme zorunludur. Öncelik, model kararından bağımsız bir operatör iş listesidir.
4. Haritada bulguyu seç. Kaynak güncelliği, bağlantı, parsel sınırı, batarya ve simülasyonda kapasite koşullarını geçtikten sonra yetkili operatör onayını ver. Simülasyon oturumu nokta veya sulama incelemesi provasını kaydeder. Gerçek gözlem oturumu 2A kapsamında insan tarafından yapılacak bir saha kontrolü taslağı açar. Plan, 2A’nın standart onay ve gerçekleşme adımlarından geçer.
5. Gerçekleşen kontrol, döneme ve parsele uygun kayıtlı MRV raporunda kaynak olarak görünür. Saha kontrolü otomatik su ya da karbon tüketimi üretmez. Prova kayıtları ayrı kalır.

## Entegrasyon sözleşmesi

`GET /api/v1/fields/:fieldId/live-scout` güncel sınır ve oturumları, aynı yolun `/:sessionId` uzantısı oturum durumunu, bulguları ve bağlı 2A/MRV kayıtlarını döndürür. `POST` ana yolda bir oturum başlatır. Alt yolda salt okunur telemetri örneği kaydı, tamamlanmış görüntü işinin içe alımı, prova ilerletme, operatör değerlendirmesi ve oturumu kapatma komutları vardır. Her yazmada oturum ve işletme yetkisi doğrulanır. Sabit istek kimliği ve içerik mevcut sonucu döndürür. Çakışan içerik veya eski oturum sürümü 409 ile reddedilir.

Canlı seri bağlantı olmadığı durumda yetkili istemci aynı gözlem oturumuna zaman damgalı telemetri kaydı gönderebilir. API, alındığı anda eski veya sıra dışı örnekleri reddeder. Güvenlik kapısı 45 saniye içinde sinyal, sınır içi konum ve en az %25 batarya ister. Eşikler prova ve saha kontrolü kayıt kapısıdır. Uçuş güvenliği sertifikası yerine kullanılmaz. Nokta ve sulama provası makineye gönderilebilen rota veya vana çıktısı üretmez.

Ham hareketli videonun otomatik coğrafi referanslanması ve çıkarım hattı, üretim püskürtme görevi, QGC/MAVLink yüklemesi ve fiziksel vana kumandası bu teslimde yer almıyor. İki fiziksel araçla saha testi ve sağlayıcı kamera bağlantısı doğrulaması yapılmadı. Görüntü ve model kaynakları mevcut yerel ML çalışma ortamını kullanır.

## Yerel kabul

Son paket `AgroMax-OS-Canli-Kesif-32-Teslim` klasöründedir. Windows başlatıcısı `desktop` ve `workspace` klasörleriyle birlikte taşınır.

- 115 sunucu ve 240 ticari test geçti. Varsayılan ticari koşuda atlanan iki PostgreSQL eşzamanlılık senaryosu ayrı PostgreSQL 16 sunucusunda geçti.
- Aynı PostgreSQL sunucusunda iki aynı istek tek taslak üretti. İşletme kapsamı, operatör yetkisi, eski telemetri, sınır dışı bulgu ve güncellenen sınır sınandı. 2A gerçekleşmesi MRV kaynağına bağlandı. Prova kaydı ve saha kontrolü su hacmi oluşturmadı.
- 17 hedefli test 1440 ve 390 piksel tarayıcı profillerinde, önceki 2A–2E / 3.1 akışlarında ve Windows WebEngine içinde geçti. Yerel Görüntü ML işçisinde kesinti sonrası toparlanma, düzeltme, eğitim, onay ve geri alma regresyonu da geçti.
- Geniş tarayıcı taraması 148 test topladı. 80 test geçti, 64 koşullu test atlandı ve dört test örneği hata verdi. Önceki paketle aynı iki açık sorun yeniden görüldü. Dijital İkiz örnek testi çevrimdışı çalışma alanının eski başlığını bekliyor. Ana Sayfa 360 piksel masaüstü tarayıcı profilinde 7 piksel taşıyor. Mobil parsel çizimi geniş koşularda zaman aşımına uğradı ve izole tekrarında geçti.
