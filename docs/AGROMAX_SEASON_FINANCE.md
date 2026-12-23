# Bölüm 3.3 · Sezon Simülatörü ve Finans Kanıt Merkezi

**Dijital İkiz → Sezon Simülatörü** veya **Çalışma Alanları → Sezon Simülatörü ve Finans Kanıt Merkezi** üzerinden sınırı kayıtlı parseli seç. En az 30 boşluksuz gün içeren güncel FAO-56 deneyi ve aynı dönemi kapsayan parsel geneli 2C kârlılık raporu gerekir. Dijital İkiz ve Araştırma kaynakları desteklenir. Seçili iki ila dört sulama takvimi aynı risk koşullarında kıyaslanır. Başlangıçtaki varsayılan değerler düzenlenebilir senaryo girdileridir.

## Hesap yöntemi

- `agromax-season-counterfactual-v1`, 1.000–3.000 deterministik koşul çeker. Aynı seed, kaynak sürümleri, ölçüm geçmişi ve parametrelerle aynı sonuç üretilir. Her çekilişte bütün stratejiler aynı hava, kota ve fiyat değişimlerini kullanır. Örnekleme, kayıtlı hava ve piyasa tahminlerinin istatistiksel kalibrasyonu yerine kullanıcının tanımladığı olasılık ve büyüklük aralıklarını kullanır.
- Su kotası bağlayıcı olduğunda her takvimin planlanan uygulamalarını orantılı kısar. Isı şoku için ET₀, her ek derece başına senaryo katsayısıyla değiştirilir. Yağış günleri ötelenebilir ve miktarı çarpanla değişebilir. Dönem dışına kaydırılan yağış ayrıca raporlanır.
- Kök bölgesi günlük hesabı mevcut FAO-56 motorudur. Uygun yerel hibrit Kc adayı seçildiğinde hesabın katsayı eğrisi değişir. Aday, tam parsel sınırı ve aynı ekim takvimiyle eşleşmeli, dönemden önce kaydedilmiş olmalıdır. Aday kullanımı araştırma gölgesinde kalır.
- Kullanıcının tarihleriyle tanımlanan kritik evrede su stresi, alt dönemdeki stres ve sıcak günler özetlenir. Verim, 2C merkez varsayımının su açığı ve sıcak gün duyarlılığıyla değişen bir senaryo değeridir. Maliyetler 2C oranlarıyla minor birimden hesaplanır. Pompa elektriği 2C’nin kWh/m³ oranıyla uygulanır. Su uygulama referansı sıfırken 2C’nin kayıtlı elektrik bütçesi sabit kalır. Gübre ve yakıt miktarı seçilen 2C seçeneğinde sabit tutulur. Girdi şoku elektrik, azot ve yakıt fiyatına uygulanır.
- P10, P50 ve P90 ampirik dağılımdan en yakın sıra yöntemiyle okunur. 2C kısıtlarını koşulların en az %90’ında sağlayan seçenekler arasında en kötü %10 ortalama marjı en yüksek olan seçilir. Uygun seçenek yoksa öneri boş kalır.
- Strateji risk puanı, simülasyondaki zarar oranının 50, kritik evre stresi oranının 30 ve kısıt ihlali oranının 20 puanlık bileşenleri toplamıdır. Ayrı kanıt kapsamı puanı doğrulanabilir kaynaklar için 20, kritik dönemi kapsayan kayıtlı yağış dizisi için 40, farklı günlerdeki kök profili eşleşmeleri için gün başına 5 ve en fazla 40 puan verir. Her iki puan araştırma göstergesidir. Kredi onayı, temerrüt tahmini, hasar tespiti veya ödeme üretmez.

## Finans kanıtı ve doğrulama

JSON paketi `agromax.season-finance-evidence.v1` sürümünü, girdi ve sonuç özetlerini, sınır özetini, kaynak kayıtlarını ve eşleşen saha ölçümlerini taşır. PDF doğrulama raporu paket özetini ve kaynak kimliklerini içerir. Kayıtlı yağış gözlemi ancak mevcut Terra Brain ölçüm dosyası kritik evrenin tamamını kapsıyorsa hesaplanır. Modeldeki referans yağış ile sahadan kaydedilmiş ölçüm birbirinden ayrı gösterilir. Bu sürümün eşik indeksi, su dengesiyle ortak `effective_rain_mm` sütununu (kök bölgesine ulaşan etkili yağış) kullanır. Yağışölçerin ham toplamı bu sütun için kaynak ve dönüşüm kaydıyla hazırlanmalıdır.

Bir yağış eşiğinin geçilmesiyle tarladaki gerçek zarar farklı sonuçlar verebilir. Bu fark parametrik sigortada baz riskidir. [Dünya Bankası tarım sigortası açıklaması](https://documents1.worldbank.org/curated/en/815061467997014687/pdf/Agricultural0insurance.pdf#page=2)

Ekrandaki **Yeniden çalıştır ve doğrula** düğmesi, saklanan girdilerle hesap sonucunu tekrar üretip özetini karşılaştırır. JSON bütünlüğü, yetkili kayıttan ayrı yolla alınmış paket özetiyle aşağıdaki komut kullanılarak karşılaştırılabilir. Bir dosyanın kendi içindeki özet tek başına yayınlayan kurumu doğrulamaz.

```powershell
node --import tsx scripts/verify-season-finance.ts <json> <trusted-sha256>
```

Veri erişimi işletme ve parsel düzeyindedir. Yeni sınırla eski kayda erişim arşiv bağlamını korur. Üretilen rapor, doğrulama ve indirme uçları yetki kapsamında çalışır. Gerçek banka, sigorta ve ödeme sistemi entegrasyonu yoktur.

## Yerel teslim ve kabul

- Windows teslimi `outputs/AgroMax-OS-Sekmeler-Guncel` klasöründedir. Uygulamayı bu klasördeki `AgroMax OS.exe` ile aç. Taşırken klasörü alt klasörleriyle birlikte koru.
- 1.200 senaryolu araştırma, aynı girdilerle tekrar üretim, PDF ve JSON indirme, yabancı işletme erişim reddi ve taşma denetimi 1440 px ile 390 px üzerinde çalıştırıldı. Windows WebEngine oturumunda da simülasyon çalıştırılıp sonucu açıldı. Ana Sayfa ayrıca 360 px üzerinde test edildi. Önceki çevrimdışı başlık denetimi güncel **İnternetsiz Saha paketi** ve indirme düğmesine bağlandı.
- Ticari test paketinde 241 uygun test geçti. Varsayılan paketin atladığı PostgreSQL testleri ayrı PostgreSQL 16 koşusuna alındı ve 3 test geçti. Bunlardan biri sezon kaydını, yabancı kaynakları ve ölçümdeki gerçek sıfırı kapsar. Sunucu paketinde 115 test, tip kontrolü ve iki derleme geçti.
- Geniş taramada çıkan Ekonomi–MRV tarih sınırı ortak işletme tarihine bağlandı. Mobil çizim testi parsel ölçeğine yaklaştırıldı. İkisi ve yerel Windows açılışı güncel paket üzerinde tekrar geçti. Son pakette Bölüm 3.3 ve düzeltmelerin 10 tarayıcı/Windows testi, eski modüllerin 14 uyumluluk testi ve ayrı sentetik görüntü işçisi akışı geçti.
- Üst sınır kontrolünde 366 gün, dört strateji ve 3.000 senaryonun salt model hesabı bu bilgisayarda bir örnek koşuda 729 ms sürdü. Bu süre ağ, arşivleme ve eşzamanlı kullanıcı yükünü içermez.
- Kabul dosyaları izole test kayıtlarıyla oluşturuldu. Gerçek sezon sonuçlarıyla risk kalibrasyonu ve finans kuruluşunun yayımlama onayı ayrı kabul gerektirir.
