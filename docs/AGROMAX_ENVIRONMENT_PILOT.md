
# AgroMax 4.4–4.5

**Çalışma Alanları → Mikro-İklim & Don Savunma** mevcut 4D yüzeyi, hazır drone DTM’yi veya bölgesel DEM’i kullanır. Güncel sağlayıcı tahmini cihazın yerel saatiyle gösterilir. Hesap 15 dakikada bir değerlendirilir ve yakın iki sağlayıcı noktası arasındaki değerler ara değerleme ile hesaplanır. Bölgesel rüzgâr hücreye özel ölçüm olarak sunulmaz. Izgara adımı, DEM örnek aralığı ve sağlayıcının bildirdiği yerel çözünürlük ayrı alanlardır.

Model yükselti farkı, yüzey çukuru, gece, rüzgâr ve bulutluluk üzerinden deneysel sıcaklık düzeltmesi yapar. Uygun yerel kayıt varsa ölçüm sapması zamanla sönümlenir. Çiğ noktası hava sıcaklığı ile bağıl nemden, yaprak ıslaklığı bir göstergeden gelir. Gösterilen sıcaklık belirsizliği saha verisiyle doğrulanmış güven aralığı sayılmaz. Operatör don eşiğini seçer. 35 °C, ürüne özel hasar sınırı yerine pilot sıcaklık inceleme eşiğidir.

## Prova ve bildirim

- Don ve dolu provaları açıkça sentetik etiketlenir. Canlı dolu uyarısı için sağlayıcıdan açık dolu sinyali gerekir. Bulut, şimşek ve yağış dolu olarak sınıflandırılmaz.
- Prova JSON’u hücreleri, zaman penceresini, kaynak koşusunu ve inceleme seçeneklerini içerir. Makine protokolü, vana komutu ve uygulama oranı içermez. 2A ve 3.2 düğmeleri ilgili parselin inceleme ekranını açar.
- Güncel ve sentetik olmayan kayıtlar Filiz’de saha kontrolüne, Kooperatif Merkezi’nde mevcut işletme erişimleri kapsamında risk sırasına yansır. Risk, yeni koşu ile güncellenir. Bağımsız arka plan alarm taraması ve fiziksel donanım kabulü açıktır.

## Veri Birleştirme Küpü

Küp, kuyruktan tamamlanan optik analiz arşivini, mevcut sınırla eşleşen sensör kayıtlarını ve desteklenen drone/ML arşivini okur. SAR ve işlenmiş İHA ölçüsü gözlem formundan veya `POST /api/v1/fields/:id/environment/observation` üzerinden yüklenebilir. SAR ürününün işlenmesi ve kalibrasyonu kaynak tarafında yapılır. Canlı Sentinel-1 sahne indirme ve işleme işi bu bağlayıcının kapsamına girmez.

- Optik NDVI/NDMI, radar VV dB, kalibre toprak su içeriği, örtü oranları, sıcaklık ve nem ayrı kanallardır. Ham radar dB ve NDMI, toprak nemine dönüştürülmez.
- Yaş, kapsama, çözünürlük ve kaynak belirsizliği etkin ağırlığı belirler. Kapsama %15’in veya kalite %20’nin altında olduğunda gözlem elenir. Aynı veri grubu için her kesitte en yeni geçerli kayıt sayılır. Çelişen kaynaklar belirsizliği artırır.
- Güvenilir yeni kaynak bulunmadığında yakın geçmiş yalnızca belirsizlik sınırı içinde taşınır. Zayıf veya eski kaynaklarda değer ve belirsizlik boş kalır.
- Parsel ortalaması, konumsuz sensör ve koordinatlı hücre gözlemi ayrıdır. Harita yalnızca konumlu kayıtların kapsamasını gösterir. Bir nokta gözlemi komşu hücrelere yayılmaz.
- Saklanan kesit kaynakların gözlem ve erişilebilirlik tarihlerini dondurur. Geç yüklenen kayıt önceki tarihli koşuya girmez. Kaynak özeti ve sonuç özeti arşivden yeniden hesaplanabilir.
- Tarla Zekâsı ve Hibrit Kalibrasyon, son küpün kaynaklı özetini karar kanıtı olarak okur. Kalibrasyon katsayıları bu özetle otomatik değiştirilmez.

**Örnek çalışma alanı.** Masaüstündeki mevcut Tekirdağ örnek parseline bağlı sentetik SAR ve İHA gözlemleri, yalnızca gösterim için sürümlü kayıtlar olarak eklenebilir. Kooperatif ve Filiz canlı risk sinyalleri bu provalardan üretilmez.

**Teknik dayanaklar.** [FAO don koruması ve inversiyon](https://www.fao.org/4/y7223e/y7223e09.htm) ve [Copernicus Sentinel-1 veri özellikleri](https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel1.html).
