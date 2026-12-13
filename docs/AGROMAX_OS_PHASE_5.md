# AgroMax OS · Ortak tarla kararı

Aşama 5, Trakya kışlık buğdayı su pilotunun sürümlü karar kaydını Tarla Zekâsı, Filiz ve bilimsel motor arasında paylaştırır. Yerel çalışma mevcut hesap, görev onayı, kaynak arşivi, yeniden değerlendirme kuyruğu ve yedek altyapısını kullanır.

| İşlev | Uygulama |
| --- | --- |
| Görev paylaşımı | Tarla Zekâsı NDVI, kaynaklar ve saha geçmişini hazırlar. FAO‑56 motoru su dengesini üretir. Bağımsız kontrol günlük girdileri, fiziksel dengeyi, stres gününü, hacmi ve maliyeti yeniden denetler. Filiz kaynaklı sonuç kaydını okur. |
| Doğrulama ve düzeltme | Geçerli hesap korunur. Hatalı çıktı, sabit girdilerle yeniden hesaplanır ve ikinci kontrolden geçer. Girdisi geçersiz koşum bekletilir. Kontrol kararları, neden kodları ve değiştirilmiş çıktının özeti arşivlenir. |
| Çelişki ve ölçüm | Aynı gün ve yöntem kapsamındaki sulama ve hava kayıtları karşılaştırılır. Bölgesel bağlam ayrılır. Uyuşmazlık inceleme talebi doğurur. Yakın tarihli örtü düşüşü ve tam kök profili ayrı bulgular olarak görünür. Kaynak veya profil kontrolü yetkili kullanıcının onayıyla Saha görevine dönüşebilir. |
| Günlük öncelikler | Ana Sayfa, güncel sınır ve geçerlilik tarihine göre gerçek parsel kararlarını listeler. Kaynak çelişkileri ve saha kontrolü öne alınır. Liste ilk 250 parseli kapsar ve en fazla 12 öncelik gösterir. |
| Yeni veriyle değerlendirme | Mevcut saha kaydı ve araştırma aktarımı sinyalleri, ayrıca düzenli tarama, su pilotunun güncel kararını üretir. Eski sürümler saklanır. Eşleşen hedef günlerde önceki ve yeni tahmin yan yana gösterilir. Farklı tarih aralıklarındaki toplamlar ayrı değerlendirilir. |
| Su ve bütçe | Aynı arşivlenmiş başlangıçtan ilave sulama yapılmayan durum ve 1., 3., 5. gün seçenekleri hesaplanır. Tek parselde etkin yağış varsayımı değiştirilebilir. İşletme karşılaştırması 2–20 parsel, ortak yedi günlük pencere, ortak veri türü ve toplam su/bütçe sınırı ister. Stresli parsel-gün, sonra su ve maliyet azaltılır. 50 bin arama düğümü sınırında kısmi sonuç gösterilir. |
| Saha sonucu | Aynı tahmin için eşleşmiş, derinliği yeterli nem ölçümü ve gerçekleşen sulama kaydı kullanılır. Ölçülen ve hesaplanan açık, mutlak hata ve kaynak kimlikleri gösterilir. Sonradan üretilen saha değerlendirmeleri kararın orijinal özetini değiştirmez. |
| Model kalitesi | Kararın yayımlandığı anda var olan bağımsız sınama kullanılır. Fiziksel model, son durumu taşıyan referans ve öğrenen aday için MAE, örnek sayısı ve varsa kapsama gösterilir. Üretim modelinin seçimi mevcut uzman onayına bağlı kalır. |
| Ortak kayıt | Ana Sayfa, Architect, Tarla Zekâsı, Dijital İkiz, Senaryolar, Ekonomi, Araştırma, Saha ve Filiz karar bağlantısını kullanır. Aynı parsel ve karar kimliği aynı hesap ve kaynağı açar. Filiz görev onayında kaydın güncelliğini yeniden kontrol eder. |

## API ve veri

`GET /api/v1/collaboration/daily` günlük öncelikleri getirir. `GET /api/v1/collaboration/fields/:id[/:decisionId]` seçili kararı, kaynakları, geçmişi, sonradan eşleştirilen saha sonuçlarını ve model ölçümünü getirir. İsteğe bağlı `depth` ve `rain` aynı arşivden geçici senaryo üretir. `POST /api/v1/collaboration/budget` ortak tarih aralığında bütçe karşılaştırması yapar ve sonuç özeti döndürür.

Karar yayınında `field_learning.pilot_reports` kaydına denetim yöntemi, kaynak sürümleri, sonuç özeti ve yeniden hesaplama girdileri eklenir. Veritabanı göçü gerekmez. Önceki aşamada oluşturulan kayıtlar arşivden okunabilir. Yeni ortak karar denetimi işçi bir sonraki değerlendirmeyi yayımladığında görünür. Mevcut `AGROMAX_FIELD_LEARNING_ENABLED`, `AGROMAX_WATER_PILOT_ENABLED` ve `AGROMAX_WATER_PILOT_ORGS` ayarları karar üretiminin kapsamını belirler.

## Kabul sınırı

İlk pilotun kapsamı kök bölgesi su dengesi ve bitki örtüsü saha kontrolüdür. Bütçe seçenekleri araştırma amaçlı hesaplanır ve uygulama emri oluşturmaz. Yerel kabul, hata düzeltme, kaynak uyuşmazlığı, kuruluş izolasyonu, bütçe ve su kısıtları, geçmiş sürümü yeniden açma ve görev onayında güncellik kontrollerini kapsar. Discovery Engine bu sürümlü karar ve kanıtları okuyabilir. Üretim kabulü için canlı model ve işçi yapılandırması, gerçek saha veri serileri ve uzman onayı gerekir.
