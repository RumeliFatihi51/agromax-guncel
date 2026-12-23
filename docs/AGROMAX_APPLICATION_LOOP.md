# AgroMax · Bölüm 2A bölgesel uygulama planı

## Çalışan akış

**Saha → Reçete** ekranı sulama, gübreleme, bitki koruma ve saha kontrolü için plan hazırlar. Kullanıcı kayıtlı yönetim bölgelerini harita veya liste üzerinden seçer. Tüm parsel seçeneği de vardır. Tarih, iş, veri dayanağı, tahmini maliyet ve uygun olduğu yerde oran her bölge için ayrı tutulur.

- **Sulama.** Güncel bölge hesabı ve yeterli veri varsa ekranda düzenlenebilir bir öneri açılır. Öneri, kök bölgesi açığının izin verilen eşiği aşan kısmını sistem verimine bölerek brüt derinliği mm olarak hesaplar. Açık eşik altındaysa hesap 0 mm verir. Eksik veya güncelliğini kaybetmiş veriyle oran alanı boş kalır. Kullanıcı öneriyi değiştirebilir ve onaylanacak hacim m³ olarak hesaplanır.
- **Gübreleme.** Kayıtlı laboratuvar referansları kaynak panelinde görünür. Kullanıcı bölgeye ait toprak/yaprak analizi referansını ve incelenen kg/ha oranını kaydeder. Planlanan ürün miktarı kg olarak hesaplanır.
- **Bitki koruma.** Uzmanın doğruladığı saha teşhisi ve uygulama kaydı planın dayanağıdır. Alan, açıklama ve maliyet kaydedilir.
- **Saha kontrolü.** Bölge için yapılacak kontrol ve saha notu belirlenir. Uygun gün ve konumdaki kayıtlı gözlem sonuçla ilişkilendirilebilir.

Aynı parsel sürümü, iş türü ve para birimindeki kayıtlı planlar karşılaştırılabilir. İşletme sahibi veya yöneticisi dayanakları inceledikten sonra onay verir. Saha ve Reçete aynı planı açar. Gerçekleşmede her bölge tamamlandı, kısmi veya uygulanmadı olarak işaretlenir. Alan, miktar ve maliyet farkları saklanır. Bildirilmeyen miktar ve maliyet boş kalır. Bağlanan saha gözleminin sürümü ve özeti sonuçta korunur. Filiz, seçili parseldeki tamamlanan uygulamaları saha kaydı olarak okuyabilir.

## Veri bütünlüğü

Yönetim bölgeleri güncel sınırdan alınır. Sunucu parsel dışına taşmayı ve bölgeler arası örtüşmeyi kontrol eder. Onay, planın özetini ve ortak saha değerlendirmesinin sürümünü dondurur. Sonraki işlemde parsel sınırı, yönetim bölgesi ve plan sürümü yeniden denetlenir. Her mutasyonun tekrarları aynı yanıtı döndürür. Eski planlar geçmişte açılabilir. `0053_application_plans.sql` uygulama ve olay tablolarını işletme kapsamında tutar.

## Dosyalar ve saha doğrulaması

GeoJSON saha raporu kaydedilmiş bölge oranlarını, birimi ve kaynağı içerir. Güncel sınırlı ve geçerli tarihli, onaylanmış sulama ve gübreleme planlarından WGS84 Shapefile ZIP ve temel ISOXML 4.3 TASKDATA ZIP alınır. ISOXML'de sulama için DDI 588, gübreleme için DDI 6 kullanılır. Plan dışındaki alanın oranı sıfırdır. Alıcı terminalde ürün ve birim eşlemesi doğrulanır. Fiziksel terminal ve saha kabulü açıktır.

Oran önerisi mevcut bölgesel su modelinin desteklediği parsel ve sezonlarda çalışır. Gübreleme oranı laboratuvar/uzman kaynağıyla elle girilir. Bitki koruma ve saha kontrolü GeoJSON saha raporu üretir.

Test, `e2e/application-plans.spec.ts` ile veya izole loopback ortamında `AGROMAX_GUIDANCE_TEST_ORIGIN` verilerek `node scripts/check-application-plans.mjs` ile çalışır. Yeni test parsellerinde iki ayrı yönetim bölgesi oluşturur. `AGROMAX_EXPORT_QA_DIR` dosyaları inceleme için saklar.

Dört akış Windows paketi ve izole PostgreSQL 17 üzerinde geçti. Testler onay, bölge oranı ve toplamları, kısmi alan, atlanan bölge, gerçekleşen maliyet, tekrar istek, belgesiz onay, bölge örtüşmesi, yanlış konumdaki gözlem, sınır değişikliği, Filiz kaynakları ve rapor erişimini kapsadı. 1440 ve 390 pikselde ekranlar açıldı. Saha kontrolünün taslak, onay ve sonuç adımları arayüzden de çalıştırıldı. Yetkileri sınırlı PostgreSQL rolü kendi işletmesinin 5 planını ve 16 olayını okudu. Başka işletmede sıfır kayıt gördü. Tip kontrolü ve ilgili 9 otomatik test geçti.

## Bölüm 2A takip kabulü

- İzole tarayıcı turu güncel bölge su hesabının oranı doldurduğunu, kullanıcının oranı değiştirebildiğini ve onaylanan reçeteyi indirebildiğini gösterdi. Ölçüm düzeltmesinden sonra hesap ve öneri yenilendi. Sahte değerlendirme kimliğiyle onay ve işletmeler arası dosya erişimi reddedildi.
- API’den dönen iki bölgeli sulama ve gübreleme dosyaları bağımsız pyshp okuyucusunda açıldı. ISOXML belgeleri 4.3 XSD doğrulamasından geçti ve bölge oranları kaynak değerlerle karşılaştırıldı. Fiziksel terminal denemesi açık.
- Sunucu testleri 115/115 geçti. Ticari koşuda 228 test geçti. O koşuda atlanan iki test, izole PostgreSQL 17.12 üzerinde ayrıca geçti. Windows WebEngine içinde Reçete ve iki tarayıcı boyutunda 3D senaryo karşılaştırması açıldı.
- Masaüstü ve mobil tarayıcı paketinde 134 senaryo listelendi. Tam koşu ve düzeltilen testlerin tekrar koşuları birlikte değerlendirildiğinde çalışan 70 senaryo geçti. Varsayılan ayarlarda 64 senaryo mevcut koşullarına göre atlandı. Reçete, 3D senaryo karşılaştırması, misafir izolasyonu, Tarla Zekâsı, Filiz, rapor indirme ve çevrimdışı kayıt testleri kabulü geçti. Test kayıtları `data/accept-2a` altında tutuldu.
- Windows paketi `outputs/AgroMax-OS-Bolum-2A-Son` dizininde yeniden üretildi. Reçete'nin düzenlenebilir oran alanı yeni EXE'nin Qt WebEngine penceresinde doğrulandı. Paket derlemesi yalnızca `workflows` kaynak dizinini tarıyor. Paketlenen sunucuda 18 masaüstü ve mobil kabul senaryosu tekrar geçti. Bu koşu Reçete, 3D senaryo karşılaştırması, kayıt düzenleme ve derlenmiş iş akışıyla PDF üretimini kapsadı.
- Bölüm 2A yazılım kabulü tamamlandı. Fiziksel ekipman terminalinde içe aktarma ve arazi uygulaması saha kabulünde açık.
