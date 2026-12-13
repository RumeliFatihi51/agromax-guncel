
# Tarla Zekâsı · Ana Aşama 3

## Kullanım

Architect, Tarla Zekâsı, Dijital İkiz, Ekonomi, Saha veya Araştırma’da **Saha deneylerini aç**. Yeni protokole güncel bir Discovery bulgusu ya da etkin işletme planı bağla. İki noktayı haritadan seç. Kontrol ve alternatif uygulamayı, ölçüm günlerini, cihaz yöntemini, derinliği ve başarı eşiğini kaydet.

Yönetici onayından sonra Saha’da başlangıç ve izleme turu için dört ölçüm işi açılır. Ekip işlerin saatini Saha’da onaylar. Ölçüm Defteri’ne hacimsel nem tekrarlarını gir veya denetlenmiş CSV olarak aktar. Uygulamanın gerçekleşen su ve giderini iki alan için ayrı kaydet. Noktasal deney sonuçları ile tarla ölçeğindeki tahmin doğrulaması ayrı hesaplanır.

**Karşılaştırma ve kanıt** bölümünde rapor oluştur. Rapor, önceki sürümleri saklar. Düzeltmeden sonra hangi ölçümün değiştiği, önceki sonuç ve yeni eşik durumu birlikte açılır. Rapor JSON olarak indirilebilir. Filiz seçili rapor sürümündeki kaynak ve sonuçları okur.

## Kabul akışı

| Başlık | Yerel uygulama |
| --- | --- |
| Saha araştırması | Discovery bulgusu, gözlem noktaları ve ilk değerlendirme özeti protokole bağlanır. Bulgunun iki noktasıyla eşleşen başlangıç ölçümleri ilk değerlendirmeye yeni kanıt olarak eklenir. Tarih, konum ve cihaz uyuşmazlıklarının gerekçesi gösterilir. |
| Eşleştirilmiş kontrol | Aynı parselde iki nokta, iki tur, aynı yöntem ve aynı derinlik. Önceden kaydedilmiş nem ve su eşiği, ölçüm kayıtları tamamlandığında değerlendirilir. Cihaz farkı, saha koşulu değişimi ve yüksek okuma dağılımı incelemeye düşer. |
| Saha ve harcama | Ölçüm işi protokolü açar. Rapor onaylanan işletme planındaki işi gerçekleşen sulama ve maliyet kaydının sürümüne bağlar. Eksik iş sonucu görünür. Ölçülmüş sıfır hesapta sıfır olarak kalır. |
| Tahmin hatası | Seçilen İkiz koşumu ile senaryo sabitlenir. Kök bölgesinin tümünü kapsayan ölçüm ve tahminden sonra kaydedilmiş tam günlük sulama girdisi aranır. Aynı senaryonun gerçekten uygulandığı günler hata hesabına girer. |
| Öğrenme | Yetkili kullanıcı aynı bağımsız ölçümlerde fiziksel, sabit referans ve öğrenen adayın sonuçlarını açar. İşletme protokolüyle sınama kuyruğa alınabilir. Gölge modunda kalır. |
| İşletme özeti | Aynı yöntem, derinlik ve uygulama çiftindeki geçerli sürümler birlikte özetlenir. Her parsel eşit ağırlık alır. Tekrarlanan parsel yılı ve düzeltilmiş fakat raporu yenilenmemiş sonuçlar dışarıda kalır. |

## Uygulama ve izlenebilirlik

- `0048_field_evidence` geçişi kuruluş kapsamlı protokol ve olay tabloları ekler. Protokol özeti, her değişiklik için beklenen sürüm ve yeniden gönderim anahtarı saklanır.
- `/api/v1/fields/:field/learning/field-evidence` deney arşivi, protokol kaynakları, işletme özeti ve yönetici model sınamalarını sunar. Deney altından onay, gözlem, toplu dosya denetimi ve kaydı, uygulama sonucu, rapor ve arşiv işlemleri açılır.
- Toplu ölçüm aktarımında dosya içeriği ve protokol sürümü önce doğrulanır. Dosya değiştirilirse yeniden denetim gerekir. Kayıt tek işlemde yapılır ve var olan gözlemler düzeltilmeden üzerine yazılmaz.
- Onaylı deney kontrollü saha gözetimidir. Sistem protokolü kaydeder ve ölçüm işi oluşturur. Gözlemsel iki nokta farkının nedensellik gücü sınırlıdır.
- Sınanabilen kapsam yerel pilotu içerir. Gerçek saha sezonlarıyla bağımsız model başarısı ve uzman yayın kararı sonraki saha kabul kapısıdır.

## Yerel doğrulama

İzole senaryoda kontrol noktasının nemi 20’den 21’e, alternatif noktanın nemi 19’dan 24’e çıktı. Kontrole göre değişim **+4 yüzde puanı**, su farkı **−1 m³** oldu. Alternatifin son ölçümü düzeltildiğinde fark **0 yüzde puanına** indi. Önceki rapor aynı özetle arşivde kaldı. Yeni rapor, düzeltilen gözlemi ve durum değişimini gösterdi. İkinci bir test, kaydedilmiş kök nemi ve sıfır sulama kaydıyla eşleşen tahminde yaklaşık **3 mm** işaretli hatayı doğruladı.

- 113 sunucu testi ve 17 hedefli bilimsel ve uygulama testi geçti.
- Geniş ticari regresyonda 222 test geçti. İki ayrı Aşama 1 PostgreSQL senaryosu kendi test veritabanı değişkenleri sağlanmadığından bu çalıştırmada atlandı.
- Ayrı yerel PostgreSQL veritabanında Aşama 3’e ait üç test geçti. Gerçek satır güvenliği rolü, ayrı işletme, toplu yükleme, rapor düzeltmesi ve şifreli geri yükleme sınandı.
- Tip kontrolü ve her iki derleme geçti. Aşama 3 Windows paketinin sunucusunda Discovery, İşletme Planı ve Saha Deneyleri için altı masaüstü ve mobil tarayıcı senaryosu geçti. Yerel Qt penceresinin doğrudan çalışması bu kabulün dışında.

Ölçülen yeni dosyalar, geçiş dahil **3.676 uygulama satırı** ve **345 test satırı** içeriyor. Sayım fiziksel satırlarla toplam **4.021**. Boş satırlar çıkarıldığında bu değerler sırasıyla 3.458 ve 336. Mevcut dosyalara eklenen bağlar sayımın dışında.
