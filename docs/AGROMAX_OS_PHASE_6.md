# AgroMax OS · Aşama 6 · Discovery Engine

## Kullanım

**Architect → Tarla Zekâsı → Tarlada ne değişti?**. Parselin son karşılaştırılabilir NDVI değişimi veya uygun üç tarihli raster çalışmasının bölgesel sonucu araştırmayı açar. Son uydu gözlemi en fazla 14 gün önceye ait olmalı ve geçerli görüntü alanı en az %80 olmalı. Bu iki sayı `discovery-evidence-v1` işletim kurallarıdır. Ölçüm ve ürün grubu için bilimsel onay eşiği olarak yorumlanmamalıdır.

Bölge içi sonuç geldiğinde araştırma aynı dosyaya bağlanır. Sistemin seçtiği kontrol noktası mevcut raster analizinin karşılaştırma noktasıdır. Eşleştirilmiş ölçümler aynı harita işi, bölge kimliği, yöntem ve derinlik üzerinden değerlendirilir. İlk yayımlanan hedef ve kontrol noktaları arşivlenir. Daha sonra gelen farklı bir raster işi bu noktaları otomatik değiştirmez.

## İnceleme modeli

| İncelenen olasılık | Kullanılan veri | Kontrol |
| --- | --- | --- |
| Alana göre değişen su koşulları | Eşli toprak nemi, beyan edilen su dağıtımı kontrolü, uygulama kayıtları, aynı seride NDMI | Aynı cihazla hedef/kontrol ölçümü ve dağıtım hattı incelemesi |
| Görüntü koşulları | Geçerli alan, karşılaştırılabilir takip görüntüleri, sahada eşli bitki örtüsü | Aynı tarihte iki noktada örtü karşılaştırması, uyumlu temiz görüntü |
| Hava ve yağış | Tarihle eşleşen NASA POWER bölgesel yağış kaydı | Yerel yağış ve azami sıcaklık kaydı, hedef/kontrol tepkisi |
| Gelişim dönemi veya tarla işi | Ekim/hasat dönemi ve aynı gözlem ailesinden geçmiş düşüş örüntüleri | Ekim, hasat ve işlemlerin tarihleri ile gelişim dönemi |

Destek, zayıflatan kanıt, bağlam ve eksik veri ayrı kaydedilir. Aynı uydu ailesindeki NDMI bağımsız saha ölçümü sayılmaz. Bir derinlikten alınan nem ölçümü kendi derinliğiyle sınırlıdır. Bölgesel yağış parselde ölçülen yağış yerine kullanılamaz. Eşli örtü değerlendirmesindeki 10 yüzde puan ve nem değerlendirmesindeki 5 yüzde puan araştırma amaçlı sınıflandırma eşikleridir. Kanıtlar çelişirse iki yön de gösterilir. Kontrol sırası, uygun adayların ayırt etmeye yardım ettiği soru sayısı ve saha yükü üzerinden belirlenir.

FAO, Copernicus ve NASA POWER kaynakları değerlendirme çıktısında sürümlü yöntemle birlikte referans olarak tutulur. Bu kaynakların rolü ölçüm ve yorumlama yöntemidir. Literatür taraması bu sürümde önceden seçilmiş resmî kaynaklarla sınırlıdır. [FAO‑56](https://www.fao.org/4/x0490e/x0490e0e.htm) · [Copernicus Sentinel‑2](https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html) · [NASA POWER](https://power.larc.nasa.gov/docs/services/api/temporal/daily/)

## Veri akışı ve işletim

- Mevcut Tarla Zekâsı değerlendirmesi Discovery motorunu çağırır. Raster hazır olduğunda ve eşli ölçüm girildiğinde mevcut kalıcı yeniden değerlendirme kuyruğu çalışır. Vakitlendirme ve mevcut işçinin işlemleri korunur.
- İşletme, parsel, sınır ve uydu gözlemi vaka kimliğine bağlanır. Saha notu uygulamada hemen değerlendirilir. Kuyruktaki iş ve saha notu aynı parsel kilidiyle sıralanır.
- `0031_learning_discovery` geçişi araştırma, saha kontrolü ve değerlendirme tablolarını ekler. İşletme kapsamı API ve PostgreSQL satır politikalarında denetlenir. 0030 ve 0031 arşivleri için geri yükleme yolları ayrı tutulur.
- Her yeni değerlendirme sabit girdi kopyası, yöntem, kesim zamanı ve hesap özeti saklar. Eski değerlendirme yeniden açılabilir. İndirilen JSON dosyası girdiyi, sonucu, kaynakları ve tekrarlanabilirlik durumunu içerir. Sınır değiştiğinde önceki dosya aynı işletme ve parselin arşivinde kalır.
- Filiz, etkin araştırmanın önerdiği saha kontrolünü ve vaka bağlantısını okuyabilir. Tarla Zekâsı aynı parselin harita, kayıtlı bölge ve sulama senaryosu ekranlarına bağlanır. Araştırma bir uygulama komutuna dönüşmez.

## Çalıştırma ve kabul

Yerel Windows paketi `outputs/AgroMax-OS-Phase6/AgroMax OS.exe` yolundadır. Ekran kanıtları `outputs/discovery-desktop.png` ve `outputs/discovery-mobile.png` dosyalarındadır. Uygulama, mevcut ticari sunucuyu ve yerel Windows depolamasını kullanır.

Geliştirme/test sunucusunda `AGROMAX_FIELD_LEARNING_ENABLED=true`, 0031 migration ve **mevcut Terra/Field Learning işçisi** gereklidir. Ticari sunucu ve Windows paketi için çalışma akışı aynı kodu kullanır. Görsel testler, gerçek tarla kıyaslamalarından ayrı, açıkça işaretli ve izole test kayıtlarıyla çalışır.

- Tip ve derleme: `npm run typecheck`, `npm run build`, `npm run build:commercial`.
- Sunucu: `npm test`, `npm run test:commercial`.
- Tarayıcı: PowerShell’de `$env:AGROMAX_DISCOVERY_BROWSER="true"` ile `npx playwright test e2e/discovery.spec.ts`.
- Windows: aynı tarayıcı kurgusu ve `AGROMAX_WATER_PILOT_WINDOWS_EXE` ile `e2e/water-pilot-windows.spec.ts --project=desktop`. Yerel Qt WebEngine, çalışma alanı doğrulamasında yalıtılmış test işletmesine bağlanır.

**29 Kasım 2026 yerel kabulü.** Tip denetimi ve iki üretim derlemesi geçti. 101 sunucu ve 193 ticari test geçti. Araştırma, genel Tarla Zekâsı, eşli bölge ölçümü ve paketlenmiş Windows kabuğu için toplam 7 tarayıcı kontrolü geçti. Ticari test, ölçüm ekleme, kesintide geri alma, iki işçiyle tekrar alma, Filiz bağlantısı, yetki, arşiv ve boş veritabanına yedek dönüşünü kapsadı.

Aşama 7'de dinamik Dijital İkiz ve Senaryolar, bu araştırmanın ölçümlerini ve kaynak zincirini kullanabilir. Saha geçerliliği için gerçek bir parselde önceden belirlenmiş hedef/kontrol protokolü, ölçüm belirsizliği ve tekrarlı ileriye dönük veri gerekir. Canlı sağlayıcı, gerçek saha ve üretim onayı yerel yazılım testlerinden ayrı kabul maddeleridir.
