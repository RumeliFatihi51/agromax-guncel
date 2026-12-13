
# Tarla Zekâsı · Ana Aşama 4

## Kullanım

Ana Sayfa’da bir parsel seç ve **Tarla kararını aç**. Kaydedilmiş ürün sezonu, bölge ve ölçüm varsa karar kartı görünür. Aynı kayıt **Bölge ve kanıt**, **Senaryolar**, **Ekonomi** ve **Saha** üzerinden açılır. Filiz’e sor düğmesi seçilen karar kimliğini taşır. Doğrulanmış ürün sezonu eksikse mevcut ürün araştırması ekranına gidilir.

Bir senaryo kaydedildiğinde, su hesabı kimliği ve özeti üzerinden kaynak karara bağlanır. Ekonomi, bu sürüme bağlı su ve gider farkını gösterir. Ölçüm işi gerekiyorsa Saha taslağı hazırlanabilir. Saha’da takvim onayı ve gerçekleşen sonuç ayrı işlemlerdir. Tam kök profili ve ilgili kayıtlar ürün bölgesinde saklanır.

Yeni saha girdisi geldiğinde önceki karar kimliği geçerli kalır ve yeni bir sürüm oluşur. Yeni kart, önceki kararın eylemini ve eklenen ya da geri alınan kaynakları gösterir. Önceki sürümden açık Saha işi varsa görünür. Tamamlanmış iş, kendi sürümündeki notu ve gerçekleşen maliyeti korur.

## Kararın dayanakları

- Dane mısır, ayçiçeği ve kışlık buğday, mevcut FAO‑56 ürün profillerine bağlıdır. Kayıtlı çeşit ve saha gelişim takvimi, hangi evrenin ve katsayının kullanıldığını açıklar.
- Kök profili, meteoroloji veya günlük sulama kaydı eksik olduğunda karar veri boşluğunu gösterir.
- Aynı günün tam kök profili ile model hesabı kontrol eşiğinin farklı taraflarındaysa sistem alanın yeniden kontrolünü ister. Önceki hesap ve yeni gözlem kendi birimleri ve kaynak kimlikleriyle gösterilir.
- Saha işi ölçüm amaçlıdır. A/B sulama senaryoları araştırma hesabıdır. Ürün performansında saha kabulü, bölge kalibrasyonu ve uzman yayını ayrı kapılardır.

## Yerel işletim

`0049_crop_decision_chains` geçişi karar ve senaryo bağlarını işletme kapsamlı tablolara ekler. `/api/v1/fields/:field/learning/decision-chain` aynı kayıtların ortak okuma ve Saha taslak girişidir. Mevcut bölge değerlendirmesi bir hesap kaydederken kararı da aynı işlemde saklar. Önceki sürüm ve aynı günün girdisi tekrarlanırsa yeni kayıt veya aynı uyarı üretilmez.

Mevcut yeniden değerlendirme kuyruğu, gelen veri için yalnızca ilgili parseli ve etkilenen bölgeleri kontrol eder. Günlük işçi eski kayıtlı sezonları da tarar. Bağlantı kesilirse açık ekranda son okunan sürüm korunur ve yeniden okuma yapılana kadar yazma işlemleri kapalı kalır. Yedek aktarımında PostgreSQL ve PGlite arasındaki tarih biçimi farkları normalize edilir ve zaman damgalarının mikrosaniye hassasiyeti korunur.

## Kabul denemesi

İzole dane mısırı senaryosunda aynı karar, bölge ve sezon referanslarıyla araştırma, Ekonomi, Saha ve Filiz’e bağlandı. İlk su hesabı yaklaşık **85,9 mm** gösterdi. Onaylı saha kontrolü ve **75 TL** gerçekleşen ölçüm gideri ilgili sürümle saklandı. Sonraki gün sonu tam kök profili aynı bölgede yaklaşık **20 mm** gösterince sistem yeni karar sürümünde uyuşmazlığı bildirdi. Önceki sürümün tahmini, senaryosu ve saha sonucu arşivde durdu. Aynı girdiyle yeniden hesap yeni bir uyarı göndermedi.

Yerel PostgreSQL’de satır güvenliği, farklı işletmenin erişim reddi, günlük işçi, uyarı tekilleştirme ve şifreli yedeğin başka yerel veritabanına geri yüklenmesi geçti. Kabul verileri kontrollü test girdileridir. Gerçek parsellerde modele güven ölçümü, bölgesel kalibrasyon ve uzman onayı ayrı yürütülür.

| Doğrulama | Sonuç |
| --- | --- |
| Tip kontrolü ve iki üretim derlemesi | Geçti |
| Sunucu regresyonu | 113 test geçti |
| Ticari regresyon | 223 test geçti. Aşama 1’e ait, ayrı PostgreSQL yapılandırması bekleyen iki test atlandı. |
| Karar, senaryo, kaynak ve Filiz testleri | 15 odaklı test geçti. Son sözleşme ayrıca 5 testle sınandı. |
| Yerel PostgreSQL | Sürümlü mısır kararı, işletme izolasyonu ve sürümler arası geri yükleme geçti |
| Windows paketinin sunucusu | 5 masaüstü ve mobil tarayıcı testi geçti. Yönetici arşiv kontrolü masaüstü ile sınırlıydı. |
