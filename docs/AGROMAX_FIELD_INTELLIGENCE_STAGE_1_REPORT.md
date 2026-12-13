# Tarla Zekâsı · Ana Aşama 1 kabul raporu

**Karar. Ana Aşama 1’in geliştirme ve yerel kabul kapsamı tamamlandı. Ana Aşama 2 olan Çiftliğin Hedefini Yöneten Planlama Motoru için geliştirme başlayabilir.** Üretim ortamı ayrı yayın ve gözlem sürecinden geçer.

## Dört teslim alanı

| Alan | Kullanım ve kabul kanıtı |
| --- | --- |
| **Bölge analizi ve Discovery** | Architect → Tarla Zekâsı → Karar Hafızası → Bölge kararları. Uyumlu görüntü, eşli ölçüm ve bölge kontrolünün etkisi kayıtlı. Sınır değişiminden sonraki arşiv sürümü önceki girdileriyle doğrulanabiliyor. |
| **Ekonomi ve saha uygulamaları** | İki ardışık gider değişikliği ayrı kaynak sürümleriyle ayrı planlar üretti. Bağımsız gider defter toplamında kaldı. Önceden onaylanmış işin bütçesi ve rezervasyon saati korundu. Yeni bütçe ile fark için inceleme açıldı. Gerçekleşen maliyet, işin onaylandığı tutarla karşılaştırıldı. |
| **Ortak karar mekanizması** | Maliyet defteri, Saha, Dijital İkiz ve Filiz aynı olay kimliğini kullanıyor. Giderle bağlı ve bağımsız planlar ayrılıyor. Eski kararların yönlendirmesi kendi kural sürümünden yeniden doğrulanabiliyor. |
| **Tarihli geçmiş ve ekran geçişleri** | Kaynak giderden veya Saha işinden Karar Hafızası’na gidilebiliyor. Önceki ve yeni koşumlar açılıyor. Olayın oluştuğu ancak henüz işlenmediği tarih seçildiğinde hesap sonucu gizli kalıyor. Kayıtlı geçmiş ve kapsam eksikleri kanıt dosyasında görünüyor. |

## Doğrulama

- **İş akışı.** İki gider düzeltmesinin doğru sırada hesaplanması, onayın korunması, Filiz bağlantısı, gerçekleşen maliyet, geçmiş kesimi ve başka işletmeye erişimin reddi API üzerinden doğrulandı. Kesinti ve yeniden deneme senaryosu, kaydedilmiş su koşumu ve şifreli geri yükleme de kabul paketinde yer alıyor.
- **Gerçek yerel PostgreSQL.** Ayrı bağlantılarda kilitlenen parsel sırası korunurken başka parsel ilerledi. Dört işçi 12 parselde 132 olayı tamamladı ve 96 doğrulanabilir maliyet koşumu üretti. Son koşuda kuyruk 728 ms’de bitti. Karar zinciri ve sekiz koşumun doğrulanması dahil 12 eşzamanlı okuma örneğinde p95 73 ms ölçüldü. Bu değerler o bilgisayardaki izole test ortamına aittir.
- **Tarayıcı.** Masaüstü ve mobilde senaryo ve ekonomi geçişi, gider kaydından karar zincirini açma, tarih filtresi ve JSON indirme doğrulandı. Discovery arşiv sürümü iki ekran boyutunda açıldı.
- **Derleme.** Tip kontrolü, web ve ticari çalışma alanı derlemeleri yerelde çalıştırıldı. Windows paketinde ticari çalışma alanı ve eklemeli `0046` geçişi bulunur. Paket içindeki sunucu derlemesinden çalıştırılan dört tarayıcı testi geçti. Yerel Qt penceresi bu kabul koşusunda açılmadı.
- **Regresyon.** 218 ticari test ve 113 sunucu testi geçti. Ticari koşuda test atlanmadı.

## Ölçülen kapsam ve sınırlar

Karar Hafızası ölçümünde 41 dosyada **6.081 boş olmayan uygulama satırı** var. Önceki 5.517 satıra göre ölçülen artış 564. Bu ölçüm testleri, dokümantasyonu, üretilmiş dosyaları ve anahtar ekranlardaki küçük entegrasyon değişikliklerini kapsamıyor. Planın 12–14 bin satır tahmini karşılanmadı.

Paket yerel tutulur. Canlı sağlayıcılarla üretim yükü ve uzun süreli üretim kararlılığı için ayrı doğrulama gerekir. Geçiş öncesinde kuyruğa yazılmamış eski gider ve bölge sürümlerinde yalnız mevcut kayıtlı kanıt açılır. Bölgesel veri, bölge ölçeğinde doğrulanması gereken girdiler için bağlam olarak saklanır.

## Ana Aşama 2’ye devir

Planlama motoru doğrulanmış koşumları, sürümlü giderleri, onaylı saha rezervasyonlarını ve eksik kanıtı aynı parsel ve sınır kimliğiyle okuyabilir. Ekran bağlantıları ve `GET /dossier` sözleşmesi olay, koşum, gider veya saha işi üzerinden bu zinciri açar. Ana Aşama 2’nin 12 parselde yüzde 30 su kotası düşüşü senaryosu kendi kabul adımında çalıştırılacaktır.
