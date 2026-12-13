# AgroMax Sezon İkizi

Sezon İkizi, Dijital İkiz, Senaryolar ve Ekonomi’de aynı parsel ve koşum kimliğiyle açılır. Mevcut kısa vadeli FAO‑56 su modeli kendi doğrulama ve kaynak koşullarıyla devam eder. Sezon hesabına bir su koşumu bağlandığında tüm seçenekler aynı başlangıcı ve hava kayıtlarını kullanır.

## Kullanım

1. Parseli seç. Sezonu, mevcut kayıtları ve varsa Architect saha bulgusunu aç. Sınırla eşleşen kayıtlar, Terra Brain veri sürümleri ve güncel Tarla Zekâsı kararının kimliği pakette saklanır.
2. Mevcut plan ve alternatif için ekim, çeşit, hasat, evre, iş ve gider satırlarını gir. Görev günü ve ödeme günü ayrı tutulur. Gider doğrudan girilebilir veya miktar ve birim fiyatla hesaplanır. Boş maliyet ile gerçek sıfır ayrı işlenir.
3. Bir sulama koşumu seçtiğinde, iki seçeneğin uygulama günlerini ve miktarlarını planlara aktar. Günler ve miktarlar modelle uyuştuğunda kuru, referans ve yağışlı koşulların stres günü ve su farkları birlikte okunur. Sezonun tamamındaki kayıtlı su miktarıyla kısa süreli model sonucu ayrı gösterilir.
4. Düşük, orta ve yüksek hasat ile fiyat varsayımlarını gir. Fire, senaryonun satılabilir miktarına uygulanır. Giderler, tahsilat, başabaş fiyatı ve marj kuruş cinsinden hesaplanır. Başlangıç kasası girildiyse haftalık kapanışlar ve en yüksek günlük açık da görünür.
5. Birden fazla parselin seçeneklerini birlikte dene. Onaylanmış Saha işleri de denetime girer. Ekip, ekipman, çalışma süresi, su ve toplam plan bütçesi kontrol edilir. Uygunsa aynı gün için saat değişikliği önerilir ve öneriler ayrı ayrı denenebilir.
6. Güncel ve uygun gerçek planın ileri tarihli işleri kullanıcı onayıyla Saha taslağına dönüşebilir. Bölge bulgusu ve koordinat doğrulanırsa ilgili kontrol işine eklenir. Saha’da operatör onayı ve mevcut kontroller uygulanır. Gerçekleşen işler sezon kaydından izlenir.
7. Kaynak değişikliği, veri eşitlenince, ekran odaklanınca ve açık ekrandaki düzenli kontrolde görünür. Yeni sürüm açılırken eski karar sabit kalır. Filiz seçili koşumu, plan farklarını, varsa bölge kontrolünü ve alternatif hava sonuçlarını açıklar.
8. Hasat fişi, tahsilat ve aynı sınırdaki giderler kaydedildikçe tahmini sonuçla kıyaslanır. Su modeli ölçüm eşleşmeleri kendi yönteminin gereklerini korur. Kayıt, girdileri ve hesap özetiyle yeniden doğrulanır ve JSON olarak indirilebilir.

## Bilimsel kapsam

Termal toplam, ekimden başlayan kesintisiz günlük ortalama sıcaklık serisinden ve kullanıcının belirlediği taban sıcaklığından hesaplanır. Veri boşluğunda hesap ilerlemez. Evre eşikleri çeşit için kullanıcının girdiği varsayımlardır. Gübre içeriği, girilen etiket oranı ve ürün miktarından türetilen miktardır. Bağımsız ürün ve bölge doğrulaması olmadan gübreleme etkisi, hastalık baskısı veya model tahmini verim çıkarılmaz. Parsel geneli sonuç bölge pikseline dağıtılmaz.

Ekonomi, girilen plan ve gerçekleşen kayıtlara dayanır. Farklı para birimleri ayrı tutulur. Tam sezon gideri, kayıt kapsamı ve boş kalan girdilerle birlikte yorumlanır. Hasat farkı kullanıcının senaryo varsayımıyla karşılaştırmadır. Agronomik model doğruluğu için bağımsız parsel-sezon ölçümleri gerekir.

## İşletim

`0037_season_twin` kayıt ve hasat tablolarını işletme kapsamlı özel şemaya ekler. Eski koşumlar eklenmeli şemada korunur. Şifreli yedek işi yeni kayıtları içerir ve önceki yedekleri okuyabilir. `AGROMAX_FIELD_LEARNING_ENABLED=true` ve mevcut AgroMax oturumu gerekir. Canlı dil sağlayıcısının kabulü ayrı kalır. Tam sezon optimizasyonu, tüm ürünler için doğrulanmış ekim ve besleme modelleri ve uzun dönem saha başarısı açık kabul işleridir.

## Yerel kabul

Çalışan pilot, izole parsel kayıtlarıyla sezon hesabını, kuru ve yağışlı su senaryosu sıralamasını, nakit farkını, parseller arası ekipman çakışmasını, veri sürümü değişikliğini ve yeniden üretimi doğrular. Saha taslağı onaylanıp sonucu kaydedildiğinde sezon kaydından okunur. Hasat fişinin tekrar gönderimi sonucu iki kez işlemez. Filiz aynı koşumu kaynak olarak kullanır. Yeni ve önceki yedek biçimleri test edilmiştir.

Windows paketi `outputs/AgroMax-OS-SeasonTwin/AgroMax OS.exe`. Çalıştırıcı yanındaki `desktop` ve `workspace` klasörlerini kullanır. Masaüstü, mobil ve Windows kabul ekranları `outputs/season-twin` altında bulunur.
