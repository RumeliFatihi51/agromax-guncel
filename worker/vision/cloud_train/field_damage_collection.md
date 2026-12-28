# Don ve dolu için uzman saha etiketi

Bu görevler için yeni aday ancak hasarın nedeni uzman tarafından ayrı ayrı doğrulanmış, ticari kullanım izni belgelenmiş görüntülerle eğitilir. Çalışma dizini `dataset.json`, RGB görüntüler ve eş boyutlu tek kanallı PNG maskelerden oluşur. Maskede 0 incelenmiş ve hedef hasarı bulunmayan alan, 1 uzman tarafından doğrulanmış hedef hasarı, 255 incelenmemiş veya bulut/gölge nedeniyle belirsiz alandır.

Her örnek `field_group`, `flight_group`, `captured_on`, `split`, `image` ve `mask` alanlarını taşır. Parsel ve uçuş kimlikleri eğitim, doğrulama ve test grupları arasında tekrar edemez. Test ölçümleri eğitim ve doğrulama ölçümlerinden sonra alınır. Dosyada `task` alanı `frost` veya `hail`, `format` alanı `folders`, `license` alanı kabul edilen gerçek lisans, `source` alanı izin belgesi ya da kaynak kaydı olmalıdır. `scope` değeri `field` olarak kaydedilir. Özel saha belgeleri ve izinleri açık bir depoya gönderilmez.

Her etiketleme oturumunda ayrıca olay zamanı, uzman kimliği (özel kayıt), bitki türü ve fenolojik evre, olay türü, olaydan önce/sonra çekim, görüntü çözünürlüğü, gözlenen hasar şekli ve varsa sıcaklık/radar/meteoroloji dayanağı saklanır. Nedeni şüpheli olan bölgeler 255 olarak işaretlenir. Dolu ve rüzgârın birleşik hasarı tek başına dolu etiketi sayılmaz. Don, kuraklık, hastalık ve fizyolojik sararma ayrı kontrol örnekleri olarak belgelenir.

Kaynak doğrulaması ve örneklerin üç bölüme ayrılması `dataset_layout.py` ile yapılır. Gerçek yayın değerlendirmesi bağımsız işletme ve sezonları kapsamalı, yanlış alarm oranını ve uzman sınırlarının örtüşmesini ölçmelidir. Etiketsiz örnekler için ölçüm veya onaylı model sonucu uydurulmaz.
