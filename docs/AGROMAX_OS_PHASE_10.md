# AgroMax OS · Aşama 10 · Tarla Ağı

## Kullanım

**Architect → Tarla Ağı** ekranında parsel ve soru seçilir. Su stresi ve örtü değişimi aynı işletmenin izinli parsel kayıtlarını farklı ağırlıklarla karşılaştırır. Örtü karşılaştırması aynı uydu veri ürünü, yöntem ve çözünürlükten gelen NDVI eğilimini ister. Ölçümler ve raporlar yeterli değilse eksik girdiler gösterilir.

İnceleme kaydedildiğinde sonuç, kaynak kimlikleri ve yöntem sürümüyle sabitlenir. Aynı içeriğin yeniden kaydedilmesi aynı koşumu verir. Kayıtlı incelemenin SHA-256 özeti açılışta doğrulanır. Açılan koşumdan Filiz’e kaynaklı soru sorulabilir. Güncel Discovery bölgesi varsa Architect hedef ve karşılaştırma noktasını açar. Aynı su pilotu raporuna bağlı arşiv ikizi varsa ilgili ikiz koşumu açılır. Saha işinde inceleme kimliği ve varsa Discovery koordinatı tutulur. Yeni gözlem aynı incelemenin geçmişinde görünür.

## Bilimsel sözleşme

- İlk kullanım alanı mevcut Terra Brain Trakya kışlık buğdayı pilotudur. Güncel geometri sürümündeki uygun rapor, ölçülmüş kök profili, eksiksiz yedi günlük su bütçesi ve kaydedilmiş tarihler kullanılır. Yağış etkin yağış olarak modellendiği biçimde gösterilir. Ekimden beri gün ve derece-gün gelişim evresinin vekil ölçüleridir.
- Benzerlikte kök derinliği, su kapasitesi, başlangıç su açığı, sulama, yağış ve ısı birikimi karşılaştırılır. Bir sınırı aşan kayıt dışarıda kalır. Aynı parsel, aynı coğrafi blok ve 2 km yakınlık kısıtları örnek sayısını şişirmeyi engeller. Karşılaştırmadan önce öğrenilemeyen saha sonucu dışarıda kalır. En az üç bağımsız saha olmadığı sürece toplu gözlem oluşturulmaz.
- Üç günlük tahmin adayında normalize edilmiş medyan fiziksel model artığı kullanılır. Eğitim daha eski sezonlardan gelir. Coğrafi grup bütün olarak ayrılır. Sınama aynı gözlemlerde fiziksel model ve son durumu sabit tutan referansla kıyaslanır. En az iki ileri test sezonu, 10 bağımsız coğrafi grup ve 50 eşleşme gerekir. İki referansta da iyileşme ve belirgin alt grup kötüleşmesinin bulunmaması gerekir. Bu eşik uzman değerlendirmesidir. Otomatik üretim modeli yayını yapılmaz.
- Geçmiş müdahale görünümü, üç günlük doğrulanabilir Dijital İkiz sonucu ile gerçekleşen sulama kaydı ve ölçülmüş su açığını eşler. Model maliyeti kendi etiketiyle gösterilir. Gözlem, uygulamanın nedensel etkisini belirlemez. Verim, tedavi etkisi, gerçek stres günü ve fatura kıyasları için daha uzun, kontrollü saha verisi gerekir.
- Saha işindeki tek derinlikli nem ölçümü, parsel kontrolü olarak saklanır. Hata güncellemesi için Terra Brain’in aynı rapora bağlanmış, derinliği tam ve uygulaması doğrulanmış kök profili gerekir.

## İşletmeler arası yayın ve gizlilik

Paylaşım yönetici veya sahip tarafından güncel parsel sınırı sürümü için açılır. Varsayılan kapalıdır. Sunucu özel tablolarda işletme kapsamını doğrular. Bölgesel yayın sabit bir üç aylık döneme aittir. Yetkili merkezi operatör, yalnızca önceki dönemden bilinen uygun sonuçlardan tek bir özet hazırlayabilir. En az beş ayrı işletme ve on iki bağımsız coğrafi grup zorunludur. Her işletmenin katkısı en çok üç sahadır. Yayın geniş örnek bantları ve on puanlık medyan aralığı taşır. Özel parsel isimleri, koordinatlar, kimlikler, fotoğraflar ve faturalar istemciye iletilmez. Bireysel ağ üyeleri üzerinden filtreli sorgu açılmaz.

İzin geri alındığında veya bir katkının sınırı değiştiğinde ilgili yayın bütünüyle gizlenir. Aynı döneme ikinci bir varyant üretilmez. Bu tasarım biçimsel diferansiyel gizlilik iddiası taşımaz. Merkezi yayının gerçek işletmelerle açılması için saha protokolü ve gizlilik incelemesi gerekir. Yerel Windows kurulumlarında farklı bilgisayarlar ayrı veritabanları kullanıyorsa ortak ağ kendiliğinden oluşmaz. Bu teslimde gerçek işletmeler arası yayın ve veri aktarımı açılmadı.

Yetki ve test onayından sonra merkezi operatör için komut. `npx tsx scripts/earth-network-release.ts --publish` seçilen `AGROMAX_DATABASE_URL` üzerinde çalışır. Yeterli veri yoksa `suppressed` sonucu döner. Uygulama ekranından merkezi yayın başlatılamaz.

## Kayıt, kabul ve açık işler

Eklemeli 0034 migration izin olaylarını, arşiv koşumlarını ve dönem özetlerini saklar. Şifreli yedek eski 0033 biçimini okumaya devam eder. Parsel, işletme, geometri ve izin revizyonu API'de tekrar denetlenir.

Yazılım testleri ileri tarih sızıntısını, komşu ve yinelenen parselleri, farklı uydu ürününü, bilimsel yayın eşiğini, izin geri çekmeyi, yabancı işletmenin erişememesini, şifreli geri yüklemeyi, Filiz kaynak bağını ve Saha görev dönüşünü kapsar. Test parselleri izole veritabanındadır.

**Bilimsel saha kabulü açık.** Bağımsız gerçek Trakya parsel-sezonlarıyla tahmin başarısı ölçülmedi. Gerçek üretim ağı yayımlanmadı. Su stresi kapsamı dışında ürün veya bölge aktarımı, kontrollü müdahale etkisi ve seçilen hatanın çiftçi kararını ne kadar iyileştirdiği 10. aşamanın açık saha maddeleridir.


## Yerel teslim kanıtı

113 sunucu testi, 13 Tarla Ağı, su pilotu ve planlama testi, 4 Discovery ve Dinamik İkiz regresyonu geçti. Tarayıcı ve Windows koşusunda 5 test geçti. Windows kabuğu testi mobilde kapsam dışıydı. Tip denetimi ve iki derleme geçti. Windows paketi tekrarlanabilir masaüstü çalıştırıcısı ile üretildi. Ekran görüntüleri izole test parsellerinden alındı. Paket ve kayıtlar yerelde kaldı.

**11. aşamaya geçiş kararı.** Yerel pilot kullanılabilir. 10. aşamanın bilimsel ve işletmeler arası yayın kabulü açık olduğundan 11. aşamaya tamamlandı olarak devredilmedi.

## İkinci yerel teslim · Kanıt denetimi ve ileri saha kabulü

- **Kanıt denetimi.** Aynı parsel, geç öğrenilmiş sonuç, 2 km içinde kalan saha, uyumsuz uydu ürünü, farklı koşullar ve yinelenen coğrafi gruplar ayrı sayılır. Bir bağımsız saha kümeden çıkarıldığında medyanın ne kadar değiştiği gösterilir. Bu duyarlılık istatistiği tek parselin tahmin aralığı değildir.
- **Model denetimi.** Yöntem `trakya-earth-evidence-v2`. Aynı parselde örtüşen üç günlük sonuç pencereleri yeniden sayılmaz. Hata ve yanlılık her coğrafi gruba eşit ağırlıkla hesaplanır. İki referansa karşı eşleşmiş hata kazanımının yüzde 95 yeniden örnekleme aralığı gösterilir. Alt sınır iki referans için de en az 0,5 mm olmalı. Son sezon kötüleşmesi, stres eşiği kaçırmaları ve yanlış alarmlar ayrı raporlanır. Sabit örnekleme tohumu raporu yeniden üretilebilir kılar. Aralık gözlenen hata farkına aittir.
- **İleriye dönük protokol.** İşletme yöneticisi en yüksek kabul edilebilir ortalama hatayı, kaçırılan stres oranını ve gerekçeyi sürümlü olarak kaydeder. Protokol, oluşum tarihinden önce çıkarılmış tahminlere uygulanmaz. İleri değerlendirme 50 eşleşme, 10 bağımsız coğrafi grup, 2 sınama sezonu ve en az 10 gerçek eşik aşımı ister. Eşikler karşılansa bile durum uzman incelemesine uygun olur. Otomatik model yayını yine kapalıdır.
- **Saha dönüşü.** Bağlı görev, kayıtlı sonuç ve nokta nem ölçümü denetim görünümünden okunur. Yalnızca doğrulanmış kök profili mevcut olduğunda modelin eşiği tutturup tutturmadığı hesaplanır. Süresi dolan kayıttan yeni göreve geçiş düğmesi gösterilmez ve sunucu da yeni işi kabul etmez.
- **Bölgesel yayın.** Yeni yayınlarda katkının ölçüm ve sulama veri sürümleri sunucudaki özel üyelik kaydına eklenir. Bir kaynak eksilir veya geçerli bir düzeltmeyle yer değiştirirse dönem özeti yayından gizlenir. Aynı dönem yeniden üretilmez. Önceki kayıtlar kendi yöntem ve özet imzasıyla okunur.

0035 migration kabul protokolü sürümlerini ekler. 0034 ve önceki desteklenen yedekler okunmaya devam eder. Bu geliştirme gerçek işletmelerin verisini kullanıma açmadı.

Yerel v2 testleri: 113 sunucu testi, tam ticari test paketi, masaüstü ve mobilde 4 kabul testi ve ayrı koşuda Windows kabuğu kabulü geçti. İlk Windows açılış testi 20 saniyelik sınırda kesildi. İzole tekrar koşusunda ekran açıldı. Her iki paket derlemesi ve tip kontrolü geçti. Görüntüler `outputs/phase10-review` altında, Windows paketi `outputs/AgroMax-OS-Phase10-Review` altında.

11. aşamanın bağımsız yerel geliştirmesine teknik geçiş mümkün. Gerçek ileri saha kabulü ve gerçek işletmeler arası yayın açık. İzole test sonuçları bu iki kalemin yerine kullanılmaz.
