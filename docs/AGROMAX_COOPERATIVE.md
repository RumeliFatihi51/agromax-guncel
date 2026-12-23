# AgroMax · Kooperatif ve Çoklu Çiftlik Merkezi

**Saha → Kooperatif Merkezi** çiftlik ve parsel risk sıralamalarını, görev kuyruğunu ve API bağlantılarını açar. Uygulama seçilen çalışma alanını merkez olarak kullanabilir. Aynı işletme, başka bir merkezle yalnızca açıkça verdiği izin kapsamında çalışır.

## Çiftliği ve ekibi bağlama

1. Merkez yöneticisi **Çiftlikler ve ekip** ekranından merkez kimliğini çiftlik yöneticisine iletir.
2. Çiftlik yöneticisi kendi çalışma alanında bu kimliği girer ve **Yalnızca izle** veya **İzle ve görev ata** izinlerinden birini verir. Yetki kaldırılırsa merkez parselleri ve bağlı görevleri açamaz.
3. Ziraat mühendisi kendi hesabındaki **Hesap kimliğim** değerini paylaşır. Merkez yöneticisi bu kimliği ekip listesine ekler ve aynı anda açık kalabilecek görev sayısını belirler. Mühendis kendisine atanan görevleri **Görevler ve SLA** ekranında başlatır, tamamlar ve saha sonucunu kaydeder. Çiftlik yöneticisi kendi işletmesindeki atamaları izler.
4. Görev oluştururken mühendis elle seçilebilir veya uygulama açık görev sayısını kapasiteye bölüp en düşük yüke sahip mühendisi seçer. Otomatik kural varsayılan olarak kapalıdır. Merkez yöneticisi eşiği ve SLA süresini belirler, isterse taramayı elle başlatır.

SLA atama anından itibaren takvim saatiyle işler. Yeniden atama ilk son tarihi korur. Ekran süresi yaklaşan, geciken, zamanında kapanan ve geç kapanan görevleri gösterir. İşlem geçmişine atama, başlangıç, yeniden atama, iptal ve saha sonucu kaydedilir. Bir parselde aynı merkezden tek açık görev bulunur. Aynı uydu sinyalinden ikinci otomatik görev çıkmaz.

## Risk kaynakları ve ölçek

Risk sırası, güncel parsel sınırına bağlı kayıtlı uydu analizindeki NDVI ve NDMI gözlemlerini AgroMax Tarla Zekâsı'nın mevcut eğilim ve kalite kurallarıyla değerlendirir. Birlikte gerileme, saha kontrolünü öne taşır. Tek indeks gerilemesi ayrıca görüntülenir. Eksik, eski ve düşük kapsamalı gözlemler kendi durumlarıyla gösterilir. Uygulama uydu sinyalini hastalık teşhisi veya sulama emri olarak kullanmaz.

Triage sorgusu izin verilen işletmeleri toplu okur, sayfada 40 parsel gösterir ve çiftlik, ürün veya önceliğe göre filtrelenir. Ekran 25.000 parselin üzerinde çiftlik filtresi ister. Bir otomatik tarama en fazla 20 saha görevi açar ve yalnızca güncel riskle atama izni olan parselleri işler. Otomatik tarama, yerel Windows/web sunucusu çalışırken gömülü işçiyle, sürekli sunucu kurulumunda ise merkez işletme kimliği eklenmiş Terra Brain işçisiyle yürür. Sunucusuz ortamda düzenli tarama için sürekli işçi gerekir.

## Dış sistem sözleşmesi

**API ve webhook** ekranında çiftlik yöneticisi ERP, meteoroloji veya makine bağlantısı oluşturur. Bağlantıyı tek parsele veya kendi işletmesine sınırlandırabilir. Bearer anahtarı ve imza anahtarı bir kez gösterilir. Değiştirmek için yeni bağlantı açıp eskisini iptal et. Her bağlantının kendi bitiş tarihi vardır. Webhook imza anahtarını yeniden üretmek için sunucu anahtarının mevcut yedekle birlikte korunması gerekir.

- `GET /api/v1/cooperative/external/{org}/{connector}/fields` Bearer token ister. Yanıt parsel kimliği, adı ve geometri özetini içerir. `next` varsa `?offset=...` ile devam et.
- `POST /api/v1/cooperative/external/{org}/{connector}/events` UTF-8 `application/json` alır. `X-Agromax-Timestamp` Unix saniyesidir. `X-Agromax-Signature` başlığı `sha256=<hex>` biçimindedir. İmza girdisi zaman damgası, nokta, istek yolu, nokta ve ham gövde baytlarıdır. Anahtar, ekranda verilen metindir. Sorgu parametresi kullanılmaz.
- Sunucu ±5 dakika dışındaki imzaları reddeder. Tekrar gönderirken aynı olay kimliğini ve aynı ham gövdeyi koru, güncel zaman damgasıyla tekrar imzala. İlk teslim `201`, aynı teslimin tekrarı `200`, aynı kimlikle farklı gövde `409` döndürür. Bir bağlantı bir dakikada 120 yeni olay alabilir. `429` yanıtında `Retry-After` değerini kullan.
- Her olay `id`, `field`, `geometry`, `observedAt`, `type` ve `data` içerir. `geometry` parsel kataloğundaki güncel özettir. `observedAt` saat dilimi içeren ISO 8601 tarihidir. Dış kayıtlar gelen kutusuna yazılır. Bir makine komutu, saha görevi tamamlaması veya doğrulanmış agronomik ölçüm olarak işlenmez.

| Olay | Veri örneği |
| --- | --- |
| `erp.expense` | `{"category":"seed","amountMinor":250000,"currency":"TRY","reference":"FAT-204"}` |
| `weather.observation` | `{"station":"İstasyon A","airTemperatureC":13.4,"precipitationMm":0,"relativeHumidityPct":67}` |
| `machine.work` | `{"machine":"Traktör 7","activity":"sowing","durationMinutes":45,"areaHa":2.4,"fuelLitres":11}` |

Erişim, güncel oturum ve işletme üyeliğiyle denetlenir. Paylaşım, görev, bağlantı ve teslim tabloları PostgreSQL satır güvenliği kullanır. Uzak sağlayıcılar HTTPS ile erişilebilen sunucu uçlarına bağlanır. Windows paketinin yerel adresi bu bilgisayarda dinler. İmza doğrulama yöntemi ve tekrar teslim davranışı için bkz. [OWASP Webhook Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html).

## Yerel kabul kapsamı

İzolasyon ve yük doğrulamasında 200 çiftlik ve 1.000 parsel içeren PostgreSQL uyumlu fixture kullanıldı. Testler bağımsız işletme erişimini, salt izleme iznini, atama, yeniden atama, yeniden gönderim, SLA, yetki iptali, anahtar iptali, geçersiz/tarihi geçmiş imza ve farklı geometri senaryolarını kapsar. Masaüstü ve mobil tarayıcıda zamanlanmış otomatik atama, üç sağlayıcı sözleşmesi ve 2D çevrimdışı regresyonu geçti. Aynı paket Windows Qt WebEngine içinde açıldı. Şifreli yedek kooperatif izinleri, tamamlanan saha görevleri, iptal edilmiş bağlantı ve gelen olayla boş veritabanına geri yüklendi. Gerçek ERP, meteoroloji ve makine sağlayıcılarının eşlemesi kendi kimlik bilgileriyle ayrıca kabul edilir.
