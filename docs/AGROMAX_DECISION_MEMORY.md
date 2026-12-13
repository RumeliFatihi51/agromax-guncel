# Tarla Zekâsı · Platform olayları ve Karar Hafızası

## Kullanım

- Architect → Tarla Zekâsı’nda Karar Hafızası açık gelir. Dijital İkiz, Senaryolar, Ekonomi, Maliyet Defteri, Saha ve Filiz’de aynı kayıt ulaşılabilir.
- Yeni su ve sezon koşumları için izleme açılır. Eski koşumları açılır listeden izlemeye al. Başlatılan izleme duraklatılabilir. İşçinin sonucu beklenirken istek sırada görünür.
- Senaryo gider satırını aynı parsel sınırındaki TRY gider kaydına bağla. Tutar düzeltildiğinde bağlı satır yeni versiyonun tutarını kullanır. Elle girilen senaryo fiyatları kendi varsayımını korur.
- Bir olayı açıp kaynak kimliğini, işleme durumunu, önceki ve yeni koşumu incele. Ortak günlerde su, maliyet ve stres farkları karşılaştırılır. Tarla Zekâsı ölçüm düzeltmesini önce mevcut su kararına bağlar. Fiziksel tahmin ve ölçülen kök su açığı ayrı okunur.
- Saha taslağı, onay, sonuç ve ölçüm zaman çizgisinde görülebilir. Uygulama kaydı, kararı verdiğin günün planını değiştirmez. Filiz kaynaklı hesap farkını ve seçili kararı açar.
- Bir planın **Kaynaklar ve sürümler** bölümünde hesap girdilerini ve bağlam kayıtlarını filtrele. İlk ve güncel koşumu seçtiğinde hangi kaynağın eklendiği, çıkarıldığı veya yeni sürüme geçtiği görünür.
- **İşletmenin kaynak takvimi** içinden Saha planındaki ekip ya da ekipman adıyla bakım, müsait olmama veya rezervasyon aralığı kaydet. Aynı kaynağı kullanan Sezon İkizi seçenekleri parseller arasında denetlenir. Yönetici aralığı kaldırdığında aynı seçenekler tekrar değerlendirilir.
- **Geçmiş bir ana dön** ile İstanbul saatiyle tarih ve saat seç. O sırada kayıtlardaki karar, koşum ve işleme durumunu gör. JSON dökümü yöntemi, kesim saatini, kapsam bilgilerini ve içerik özetini taşır.
- Tarihli görünüm, o anda incelemenin hangi aşamada olduğunu ve istenen verinin türünü de saklanan işlemlerden getirir. Sezon İkizi’nin doğrulanmış su koşumu varsa kök bölgesi veri setine giden zincir kaynak dökümünde görünür.
- **İşletme genelinde kararlar** parsel adından süzülebilir. İnceleme gerektiren kararları, kaydedilmiş kaynak çakışmalarını ve bekleyen olayları gösterir. Bir parselin ilgili kararına buradan gidilir.
- **Karar gerekçeleri** her olayın hesap girdisi, bağlam veya saha sonucu olarak nasıl ele alındığını ve seçilen işlemi gösterir. Bir kaynak sürümü eşleştiğinde kimliği ve sürümü görünür.
- Bağlı Saha işi gerçekleştiğinde süre, su ve gideri ilk planla karşılaştır. Hasatta aynı seçeneğe bağlanan miktarlar olay sırasına göre birikir. Tahsilat tutarı eksikse ilgili sonuç boş görünür. Kök su açığı ölçümü eşleştiğinde ilgili model koşumu ve ölçüm kaynağı tutulur.
- **Karar inceleme kuyruğu** kaynağı kaldırılan ya da tekrar doğrulama isteyen koşumları toplar. İncelemeyi üstlen, gereken ölçümü veya işletme kaydını iste ve sonucu ekip içi açıklamayla kaydet. İncelemenin kapatılması hesap onayı vermez.
- **Bölge kararları** Architect → Tarla Zekâsı → Karar Hafızası bölümünde açılır. Discovery ve Bölge İkizi kayıtlarını kaynak ve etkiye göre süz. Saha kontrolünün hangi önceki değerlendirmeyi etkilediğini, yeni yayında hangi hipotezin değiştiğini ve kaynaktaki ölçüm bölgesini gör. Eski Discovery sürümünü açabilir, Bölge İkizi hesabını dondurulmuş girdilerle tekrar doğrulayabilir ve olay kaydını indirebilirsin.
- **Kaynak ve karar zinciri** Maliyet defterindeki gider ayrıntısından, Saha işinden veya izlenen hesap sürümünden açılır. Aynı olay kimliğiyle gider sürümleri, önceki ve yeni koşum, etkilenen saha işleri, inceleme durumu ve gerçekleşen sonuç görünür. Seçilen tarihte işçi henüz işlememişse hesap sonucu görünmez. Kanıt sayfası JSON olarak indirilebilir.
- Terminal hata için yönetici **Yeniden sıraya al** işlemini kullanabilir. İlk olay kendi hata ve deneme geçmişiyle kalır. Sonraki deneme ayrı kayıt olarak işlenir.

## Uygulama

`0038_platform_decision_memory` mevcut kayıt yayınıyla aynı işlemde kalıcı olay üretir. Parsel, saha ve gider kaydı, uydu yayını, NASA POWER, Terra Brain veri sürümü ve düzeltmesi, su pilotu, Saha iş olayları, hasat ve ölçüm eşleşmeleri kapsamdadır. Kayıt türüne göre kaynak sürümü ve bileşik işletme alanı tekrarı engeller. Olay ayrıntıları fotoğraf ve serbest saha notu içermez.

İşçi aynı parselde olay sırasını korur. Parseller birbirini beklemeden çalışabilir. Kaynakla aynı işlemde üretilen olay, koşum ve yayın arasında kesintiye karşı tekrar denenebilir. İşçi çıktıyı ve durumu aynı işlemde yazar. Hata plan etkisini geri alır ve artan beklemeyle hatayı kaydeder. Beşinci başarısızlık terminaldir. İzleme en fazla 24 aktif koşumla sınırlıdır.

Su karşılaştırması mevcut Tarla Zekâsı ve FAO‑56 yollarını kullanır. Yeni hava penceresine sığmayan tarihli sulama gerektiriyorsa kullanıcı incelemesine geçilir. Bağlı su koşumu ancak aynı plan uygulama takvimini ve gider varsayımını koruyorsa sezon planına otomatik geçirilir. Parsel sınırı değişirse eski karar arşivde kalır. Gözlemler, görevler ve model çıktıları ayrı kayıt türleridir.

Yerel Windows işçisi `commercial/desktop-sample.ts`, ayrı çalışan işçi `scripts/terra-brain-worker.ts` üzerinden işler. Uygulama ve işçi için Tarla Zekâsı etkin olmalı. API yolu `/api/v1/fields/:id/learning/decision-memory`. Şifreli yedek karar tablolarını ve kaynak takvimini içerir. Geri yükleme sırasında tetikleyiciler tekrar olay çıkarmaz. Önceki yedek şemaları desteklenir.

`0039_decision_memory_provenance` girdi ve bağlam rolleriyle yeniden üretilebilir kaynak dökümü ekler. İzleme ve yeni koşum kaydı kaynak özetiyle birlikte yazılır. Eski koşumun dökümü ilk açılışta doğrulanmış manifestodan türetilebilir. Güncel sürüm bilgisi bu arşiv dökümünün yanında ayrı alan olarak okunur.

`0040_decision_resource_calendar` saha rezervasyonu ve uygunluk değişimlerinin eski ve yeni saat aralıklarını işler. Tarih, kaynak ve saat kesişimi üzerinden etkilenen kararları bulur. Tam sınırda birleşen iki saat aralığı çakışmaz. Kaynak denetimi agronomik inceleme durumunu değiştirmez. İşçinin eski sonuca dayanarak onay vermesini önlemek için Saha onayı mevcut uygunluk takvimini kendi işlemi içinde okur.

`0041_decision_state_history` izlemeyi başlatma, ilerletme, duraklatma, sürdürme ve arşivlemeyi tarihli olarak kaydeder. Eski izlemelerin göç öncesi durum serisi için eksik kapsam gösterilir. Discovery bulgusu, saha kontrolü ve değerlendirme yayını olay akışına girer. Sezon kaynağı değişikliği için değerlendirme yayını dikkate alınır.

`0042_decision_impact_assessments` ve `decision-impact-v1` kuralları olayın sınırını, hesap dönemini, eski ve yeni kaynak kimliklerini, girdi veya bağlam rolünü ve örnek veri kökenini değerlendirir. İşlem seçimini bir özetle kalıcılaştırır. Hesabı tekrar çalıştırma kararı, yeni koşumun başarıyla yayımlandığı anlamına gelmez. İkisi ayrı okunur.

`0043_decision_review_cases` hesap engellerine ekip takibi ekler. İşçinin kaynak etkisi, insanın inceleme işlemi ve kaynak olayı ayrı kayıt olarak korunur. İki kullanıcı aynı sürümü düzenlediğinde ikinci değişiklik yeni karar durumunu ezemez. Bir kullanıcı yeni koşum kaydederse önceki koşuma bağlı açık incelemeler gerekçesiyle kapanır. Yeni koşum aynı engelle karşılaşırsa inceleme geçmişi korunarak yeniden açılabilir.

`0044_decision_event_source_evidence` uydu analizi, NASA POWER, Terra Brain veri sürümü ve düzeltmesi, Discovery değerlendirmesi ve su pilotu için yayım kanıtını aynı işlemde saklar. Uydu analizi için son 60 gözlemin NDVI kapsamını tutar. Veri yetersizse ya da geçerli alan mevcut Tarla Zekâsı eşiğinin altındaysa görüntüyü bağlam olarak kaydeder. Önceki yayımın kapsamı aynı sağlayıcı kaydı yeniden yazıldığında geçmiş olayda korunur. Göçten önceki olaylar ilk kaydedildikleri kanıt kapsamıyla açılır.

`0045_decision_region_impacts` eşli ölçümü, bölge girdisi ve kontrolünü, yeni Bölge İkizi hesabını ve sınır sürümü değişimini kaynak işlemiyle aynı anda olay kuyruğuna yazar. Olay başına her bulgu veya bölge-sezon için tek etkiden oluşan geçmiş, sürüm kimliği ve içerik özetiyle saklanır. Bölgesel kararlar bir su veya sezon koşumunun izlemeye alınmasına bağlı olmadan kaydedilir.

Discovery görüntü karşılaştırması aynı sağlayıcı, yöntem ve çözünürlükteki geçerli NDVI gözlemini ilk sinyalden sonraki 14 gün içinde arar. Geçerli görüntü alanı için alt sınır yüzde 80’dir. Bölge İkizi, parsel ölçeğindeki uydu verisini bölgeyle eşleşene kadar bağlam olarak gösterir. Eşli saha verisi aynı alan işine, bölgeye ve uygun gözlem gününe bağlanır. İnceleme durumu geldiğinde önceki hesabın kanıtı korunur. Hesap değişikliği, modülün yeniden üretilebilir yeni sürümü yayımlandığında gösterilir.

Arşivlenen sınırların sürümleri okunabilir. Saha kontrolü yalnızca geçerli sınır üzerindeki kayıtlarda, ilgili hesap sürümüyle birlikte gösterilir. Göçten önce kuyruğa yazılmamış eski bölge girdileri için geriye dönük olay üretilmez. Yüksek sayıda bulgusu olan parselde bir olay en fazla 96 Discovery ve 96 bölge-sezon kaydını inceler. Sınıra ulaşıldığı sonuçta görünür.

`0046_decision_expense_evidence` giderin önceki ve sonraki sürümünü maliyet kaydıyla aynı işlemde kuyruğa ekler. İşçi, TRY cinsinden ve aynı parsel/sezon kapsamındaki bir gider sürümünü yalnız bu kaydı fiyat girdisi olarak kullanan faaliyetlerde uygular. Aradaki sürüm eksikse insan incelemesi açılır. Birbiri ardına iki maliyet düzeltmesi gelirse her ikisinin hesap sürümü ayrı korunur. Planın kullanmadığı gider, güncel defter toplamını değiştirir ve plan hesabı aynı kalır.

Saha işi, onaylandığı hesap sürümüne bağlı kalır. Maliyet farkı oluşursa görev ve kayıtlı bütçesiyle birlikte incelemeye alınır. Çiftçi gerçekleşen süre, su ve gideri kaydettiğinde sistem değerleri işin onaylı bütçesiyle karşılaştırır. Bir hesabın yeniden yayımlanması işin rezervasyonunu, fiyatını veya onayını güncellemez.

| Sorgu | Dönüş |
|---|---|
| `GET ?track=…&run=…&compare=…` | İzlenen kararın doğrulanmış kaynakları ve iki sürüm arasındaki fark |
| `GET ?track=…&resources=true` | Sezon planının son kaynak denetimi ve önceki denetimler |
| `GET ?asOf=…&track=…` | Seçilen ana kadar kaydedilmiş durum, geçişler, olay işleme kapsamı ve döküm özeti |
| `GET /calendar` | Seçili işletmede tarih aralığındaki kaynak kayıtları |
| `GET /workspace` | İşletmedeki parsellerin izleme, inceleme ve kuyruk durumu |
| `GET /impacts?track=…` | Kararın işlem gerekçeleri ve eşleşen kaynak sürümleri |
| `GET /reviews` ve `GET /reviews?case=…` | İnceleme listesi ve seçilen incelemenin işlem geçmişi |
| `GET /regions` | Bölge olayları, kaynak ve etki filtreleri, tarihli sürümler ve sayfalama |
| `GET /regions?item=…` veya `GET /regions?event=…` | Seçilen bölge kaydının özeti veya kaynak olayın bölgeye etkileri |
| `GET /dossier?kind=expense&source=…` veya `GET /dossier?kind=operation&source=…` | Gider veya saha işi merkezli ortak karar zinciri |
| `GET /dossier?track=…`, `?run=…` veya `?event=…` | İzleme, koşum ve olay üzerinden daraltılmış zincir. `asOf` ile tarihli görünüm |
| `POST /reviews` | Sürüm kontrollü inceleme işlemi, veri isteği veya kanıt bağlantısı |
| `POST /calendar` | İşletme sahibinin veya yöneticinin kaynak aralığı açması ya da kaldırması |
| `POST action=retry` | Yetkili kullanıcının terminal olayı ayrı bir deneme olarak sıraya alması |

## Kabul durumu ve açık işler

Kök nemi profili Terra Brain içe aktarım işçisiyle yayımlandı, mevcut değerlendirme çalıştı, izlenen su koşumu yeni sürüm üretti ve profil kaynak kimliği Karar Hafızası’nda kaldı. Bağlı gider değişikliği yeni sezon sonucu ve Filiz kanıtı üretti. Saha onayı ve gözlemi karar zaman çizgisine döndü. Tekrarlı tüketim, kısmi yazım hatası, yeniden deneme, başka işletmeye erişim, parsel sınırı değişikliği ve geri yükleme izole testlerle sınandı.

Bölge ve Discovery olayları yerel veritabanında doğrulandı. Testler eşli ölçümü, değişen hipotezi, uyumsuz görüntü yöntemini, düşük görüntü kapsamasını, sentetik sahnenin dışlanmasını, başka işletmeye erişim reddini ve arşiv kaydının yedekten dönüşünü kapsıyor.

Su, sezon, Discovery ve Bölge İkizi sürümleri mevcut hesap yollarından yayımlanır. Elle girilen ekipman uygunluğu ve onaylı iş saatleri denetime girer. Yerel teslim ve sonraki aşama için devir kapsamı [Aşama 1 kabul raporunda](AGROMAX_FIELD_INTELLIGENCE_STAGE_1_REPORT.md) kayıtlıdır.
