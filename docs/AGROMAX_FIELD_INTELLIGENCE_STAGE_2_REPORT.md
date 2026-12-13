# Tarla Zekâsı · Ana Aşama 2 kabul raporu

## Kullanım

Dijital İkiz, Ekonomi veya Saha içinden **İşletme planını aç** düğmesini seç. Yeni çalışmada ortak günlük su kotasını, varsa kalan dönem kotasını, ekip süresini, bütçeyi ve açılış nakdini gir. Su kotası değişikliği başlangıçta yüzde 30 olarak gelir. İki ila 16 parsel eklenebilir.

Her parsel için kayıtlı bir Sezon İkizi koşumu ve mevcut seçenek seçilir. Kısmi uygulama, ölç ve bekle ile yedek plan da aynı koşumdan açıkça eşleştirilir. İşletme düzeyindeki seçenekler bu kayıtlı parsel planlarının birleşimidir. Girdi durumu, sınır, kaynak ve iş takvimi her hesapta yeniden kontrol edilir.

Sonuçta mevcut planın kotayı ne kadar aştığını, uygun birleşimleri, değişen parselleri, saha işlerini, plan bütçesini ve tarihli nakit farkını görebilirsin. Eşikler bölümünde diğer parseller sabitken tek parselde seçenek değiştirmenin gereken suyu ve nakdi gösterilir. Uygun birleşim bulunamazsa tek kısıtı gevşetme denetimi hangi kaynak artışının yeterli olabileceğini araştırır.

## Çalışan teslim

| Kabul konusu | Uygulama |
| --- | --- |
| **Ortak karar** | Günlük ve toplam su, ekip süresi, bütçe, nakit, ekipman ve ekip rezervasyonları birlikte kontrol edilir. Saatler yarı açık aralıkla karşılaştırılır. Mevcut ve gerçekleşmiş saha suyu kotadan düşülür. Eksik girdi engel olarak gösterilir. |
| **Kota krizi** | Mevcut plan, azaltılmış kota altındaki mevcut plan ve bulunan uygulanabilir birleşimler ayrı değerlendirilir. Seçenek sırası parsel önceliği, su veya varsayılan hasat marjına göre değişebilir. |
| **Nakit** | Ödeme günleri ve kullanıcı tarafından kaydedilmiş hasat tahsilat varsayımları birleşir. Aynı günün ödemeleri varsayılan tahsilattan önce fonlanır. Açılış nakdi girilmişse ilk açık ve gereken kaynak hesaplanır. |
| **Onay ve Saha** | Yönetici onayı hesap ve kaynak özetine bağlıdır. Saha’ya tek işlemde taslak açılır. Eski onaylı işler korunur. Aynı istek tekrarlandığında tek sonuç kalır. İş Saati değiştirilirse veya diğer işler kotayı etkilerse Saha onayı güncel portföyü kontrol eder. |
| **Yeni kriz kararı** | Yeni onay eski planın onay kimliğini açıkça belirtirse eski plan arşive alınır. Yalnızca eski planın bekleyen taslakları iptal edilir. Onaylı ve tamamlanmış işler geçmişte ve mevcut rezervasyonlarda korunur. |
| **Paylaşım ve geçmiş** | İkiz, Ekonomi ve Saha aynı kaydı, Filiz kaynak kimliği ve özetiyle aynı bilgiyi okur. Onaylanmış işler Saha’daki kayıtlarından plana geri bağlanır. Veri ve sonuçlar sürüm özetiyle saklanır ve JSON olarak indirilebilir. |

## On iki parsel kabul senaryosu

İzole PostgreSQL fikstüründe mevcut plan **1.200 m³**, düşüş sonrası günlük kota **840 m³** oldu. Bir çalıştırmada sistem **800 m³** kullanan bir birleşim buldu. Dört parselde seçenek değişti. Fikstürde toplam plan bütçesi **12.000 TL’den 8.800 TL’ye** indi. Arama hesap sınırında durduğundan bu sonuç doğrulanmış bir adaydır. Tüm olası birleşimler üzerinde en düşük bütçe kanıtı yoktur.

Testler ayrıca bilinmeyen ölçüm ile sıfır su ayrımını, nakit eşiğini, önceliği, ekip çakışmasını, mevcut rezervasyonu bir kez saymayı, başka işletmenin erişiminin reddini, izinsiz onayı, onayın tekrarlanmasını, saha saati değişikliği reddini ve şifreli yedekten dönüşü kapsar.

## Yerel doğrulama

| Denetim | Sonuç |
| --- | --- |
| Sunucu regresyonu | 113/113 geçti. |
| Ticari çalışma alanı regresyonu | 222/222 geçti. |
| Son planlama motoru ve yerel PostgreSQL | 4/4 geçti. Plan değişiminde 11 bekleyen taslak iptal edildi ve daha önce onaylanmış iş yeni planda korundu. |
| Tarayıcı | İşletme Planı, Sezon İkizi ve Discovery akışları masaüstü ve mobilde 6/6 geçti. |
| Windows paketi | Yeni başlatıcı ve uygulama derlendi. Paketin içerdiği sunucuda İşletme Planı akışı masaüstü ve mobilde 2/2 geçti. Qt penceresi bu testin kapsamına girmedi. |
| Tip kontrolü ve üretim derlemeleri | İki derleme ve tip kontrolü geçti. |

On yeni uygulama dosyasında 1.407 boş olmayan satır ölçüldü. Mevcut kodda yapılan entegrasyon değişiklikleri, testler ve fikstürler bu sayıya dahil edilmedi.

## API ve dağıtım

- `GET /api/v1/farm-planning` işletmenin kayıtlarını listeler. `GET /parcels/:field` seçilen parselin kayıtlı Sezon İkizi seçeneklerini verir.
- `POST /api/v1/farm-planning` hesaplar ve sürümlü taslak kaydeder. `GET /:id` planı ve bağlı Saha işlerini açar.
- `GET /:id/check` güncel koşulları denetler. `GET /:id/relief` kayıtlı senaryoda tek sınırı gevşetmenin sonucunu verir. Arama kapsamı her satıra eklenir.
- `POST /:id/approve` yetkili kullanıcı onayını ve taslakları aynı işlemde yazar. Açık işler bittiğinde `POST /:id/retire` arşivler.

`0047_farm_portfolios` eklemeli geçiştir. Hesap `agromax-farm-portfolio-v1` yöntemiyle dondurulur. Eski şifreli yedekler önceki şemalarıyla açılır. Yeni şema plan, onay ve bağlantılı Saha kayıtlarını korur.

## Yerel kabulün sınırı

Planlama sayısal olarak kayıtlı seçenekleri karşılaştırır. Ölçümün yerini alan otomatik agronomik seçenek üretimi, gerçek saha sonuçlarıyla uzun süreli doğrulama ve canlı ortam yük çalışması için ayrı kabul gerekir. Zaman eşiği kayıtlı iş başlangıcına dayanır. Bir ürünün biyolojik olarak en geç sulanacağı zamanı hesaplamak için sahadan doğrulanmış ek veri gerekir. Üretim yayın işlemi bu çalışmanın kapsamı dışındadır.

Kayıtlı parsel seçenekleriyle ortak kriz planlama akışı yerel kabulü geçti. Ana Aşama 3, **Kanıt, saha deneyleri ve öğrenme**, bu planın sürümü ile Saha’daki onaylı ve gerçekleşen iş kayıtlarını kullanabilir.
