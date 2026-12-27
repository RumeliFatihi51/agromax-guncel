# AgroMax OS · Tur 2B ve Faz 3 teslimi

24 Aralık 2026 · Yerel Windows sürümü

## Uygulanan işler

- Ortak yaşam döngüsüne filo, istasyon, kapasite, güneş–su, sağlık radarı, B2B, menşe ve makro modülleri eklendi. Beş işletme modülü işletme kapsamına, diğerleri gerçek parsel sınırına bağlandı. Öncesi/canlı/sonrası, dört aşamalı çıkarım, kaynak SHA-256 özeti, etki bağlantıları, geri besleme ve model yönetimi ortak altyapıyı kullanıyor.
- Filiz parsel ve yetkili işletme çıkarımlarını kaynak geçmişiyle okuyor. Örnek veri görünür; yetersiz kanıt için boş tahmin aralıkları gösteriliyor.
- Don uyarısı doğrulanmış güncel hava hesabını, rüzgârı, istasyon/araç durumunu ve şarj rezervini kontrol ederek operatör onaylı keşif kontrolü taslağına dönüşüyor. Rüzgâr veya pil engelinde erteleme, koşullar değişirse bekleyen taslağın iptali var. Fiziksel uçuş komutu yok.
- Filo bakım/arızası bağlı 4.3 kapasite kaydı ve 5B ilanlarını duraklatıyor. Kullanılabilir hale geldiğinde yeniden açma uygulanıyor. Mevcut rezervasyon ve ödeme kayıtlarına otomatik müdahale yapılmıyor.
- Görüntü uzman etiketleri, güncel toprak tahlili beyanı ve bitki stres hafızası 2A kontrolü, 2C koşullu gelir duyarlılığı ve 3.3 risk incelemesine bağlandı. Aynı dönem gerçek hasat karşılaştırması ve onaylı kalibrasyon olmadığında rakamsal verim düzeltmesi uygulanmıyor. Baz fizik, miktar ve muhasebe sonuçları ayrı korunuyor.
- Anlaşılır Analiz TR-2'nin yedi olgu bölümü korundu. Vektörel KPI, kâr senaryo bantları, enerji/su grafikleri, geometri/zon haritası, plan/gerçekleşen ve öncelik tabloları ve ayrı AI/ML değerlendirmesi eklendi. PDF özet kilidi değişen/yanlış digest için 409 dönüyor.
- B2B moderasyonunda görünmez karakter/leet/ayrılmış ifade tespiti, ölçülebilir teklif anomali işaretleri, gerçek belge ve görselin SHA-256 doğrulamalı OCR bekleme kuyruğu, operatör bekletmesi, itiraz çözümü, geri besleme ve insan onayıyla yayın/ret işlemleri eklendi.

## Dosya grupları

| Alan | Başlıca dosyalar |
| --- | --- |
| Şema | commercial/db/migrations/0083_tur2b.sql, 0084_ocr_review_file.sql, meta/_journal.json |
| Yaşam döngüsü | commercial/lifecycle/{api,cache,evidence,extended-evidence,inference,scope}.ts, shared/lifecycle.mjs |
| Filiz | commercial/assistant/context.ts, service.ts |
| Otomasyon | commercial/operations/{automation,watch,fleet-api,fleet-compiler,clearing-api,trade-market-model,trade-market-engine}.ts, commercial/station/api.ts |
| Risk | commercial/operations/field-risk.ts, application-api.ts, roi-mrv/{api,model}.ts, season-finance-{api,model}.ts |
| PDF | commercial/operations/{guide,guide-api,guide-visual}.ts |
| Moderasyon | commercial/operations/{active-risk,moderation-v2,trade-policy,trade-screen,trade-api,trade-market-api,trade-deal-evidence}.ts |
| Arayüz | src/features/platform/{ModuleLifecycleCopilot,FleetDesk,StationMesh,ApplicationDesk,RoiMrvDesk,SeasonFinance,TradeDesk}.jsx |
| Kabul | commercial/lifecycle/tur2b.test.ts, commercial/operations/{clearing-api,trade-api}.test.ts, commercial/microclimate/environment.test.ts, e2e/tur2b.spec.ts |

## Doğrulama

- Sunucu: 115/115.
- Genel ticari paket: 291 geçti, iki PostgreSQL yük testi ilk genel paket dışında kaldı; her ikisi ayrı PostgreSQL 17.12 koşumunda geçti.
- PostgreSQL 17.12: 0083 ve 0084 migration, dört yaşam döngüsü testi (gerçek PostgreSQL), yeni kapsam, RLS ve sekiz modülün Filiz bağlamında okunması. 
- Son değişikliklerden sonra seçili eski/yeni ticari testler: 11/11; don keşif entegrasyonunda 3/3; itiraz/OCR dosya kabulünde 1/1.
- Masaüstü 1440 ve mobil 390: 2/2; sekiz ekranın her birinde dört çıkarım aşaması ve üç bandın gösterimi.
- TypeScript tip kontrolü ve ticari üretim derlemesi başarılı.
- Windows EXE'de sekiz ekran açıldı; PDF HTTP 200, yanlış digest HTTP 409. 26 sayfalık, vektörel çizimleri doğrulanmış örnek PDF ve ekran kanıtları outputs/AgroMax-Tur-2B-Faz-3-Kanit klasöründe.

## Açık kabul koşulları

- Yerel OCR çalıştırıcısı yapılandırılmadı. Belgeler gerçek içerik/özetle manuel incelemeye alınır; otomatik OCR sonucu veya doğruluk uydurulmaz.
- Yerel ML öğrenme ve sürüm omurgası mevcut; yeni modüller için bağımsız saha/işletme sonuçları ve moderatör eğitim örnekleri gerektiğinden onaylı model üstünlüğü veya gerçek olasılık doğruluğu ilan edilemez. İşletme kapsamlı kayıtlar tek işletme içinde parçalara ayrılıp yapay bağımsız test yapılmaz.
- Görüntü ve toprak kanıtından güvenilir ürün kaybı veya doz katsayısı çıkaracak bağımsız agronomik kalibrasyon henüz yok. Bu sinyaller kontrol/uyarı üretir. Aynı koşuma/döneme eşleşen doğrulanmış hasat ve bağımsız model onayı gelirse gelir duyarlılığı hesaplanır.
- İstasyon güvenliği kayıtlı konfigürasyon ve doğrulanmış hava tahmini ile sınanır; fiziksel istasyon/drone telemetrisi saha kabulü bekler. Makro yayımları mevcut anonimlik eşiklerini kullanır.
- Uygulama kapalıyken çalışan mevcut arka plan işçisi korunmuştur. GitHub, Vercel, dış anahtar veya disk temizliğine müdahale edilmedi.

## Yerel teslim

Windows başlatıcı: outputs/AgroMax-OS-Tur-2B-Faz-3/AgroMax OS.exe
Masaüstü AgroMax OS kısayolu bu paketi gösterir.

