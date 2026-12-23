# Bölüm 4.1 · 4D Fizik İkizi

**Dijital İkiz → 4D Fizik İkizi** ve **Çalışma Alanları → 4D Fizik İkizi** aynı parseli açar. En az 24, en fazla 72 saat için ortak yağış olayını ve iki ayrı sulama olayını tanımla. Arazi kaynağını, kök derinliğini ve en fazla dört toprak katmanını seç. Başlangıç nemi için ölçüm seçilirse kaydın önceki 14 güne ait olması, tüm model katmanlarını boşluksuz kapsaması ve doygunluğu aşmaması gerekir. Katman varsayımları ayrıca düzenlenebilir.

## Yüzey ve çözünürlük

Mapzen Terrain Tiles z13 döşemeleri veya güncel parsel sınırına bağlı doğrulanmış drone DTM kullanılır. Mapzen için ekran döşeme piksel aralığını ve analiz aralığını ayrı gösterir. Yerel üretim çözünürlüğü bilinmediğinden hesap ızgarası en az 30 m ile başlar. Drone için doğal DTM çözünürlüğü, özel türev piksel aralığı ve analiz hücre boyutu ayrıdır. Hücreler parsel çevresine ve iç boşluklara göre kesilir. En uzun eksende en fazla 28 hücre ve en az 1 m aralık vardır. Eksik iç hücreler modelin başlamasını engeller. Harita için kaynak ve sınır sürümü dondurulur. [Mapzen Terrain Tiles veri kaydı](https://registry.opendata.aws/terrain-tiles/)

Model çevrede örneklenebilen yüksekliklerden en düşük taşma yolunu, hücre eğimini ve çukur depolama eşiğini hesaplar. Komşu hücreler arasındaki taşınan su hacimle aktarılır. Parsel dışından gelen akış, rüzgâr ve gölgeye bağlı mekânsal ET, yeraltı suyu geri beslemesi ve gübre taşınımı açık model genişletmeleridir.

## Hesap ve saha kıyası

Her saat yağış ve sulama yüzeye eklenir. Toprak iletkenliği, doygunluk ve boş hacim infiltrasyonu sınırlar. Katmanlar tarla kapasitesinin üzerindeki suyu aşağı taşır. Son katmanı terk eden su derine süzülmedir. ET talebi önce yüzeyden ve ardından kök bölgelerinden karşılanır. Akışa geçen su bir sonraki saatte komşuya veya açık sınırdan parsel dışına taşınır. Bu, eşiklere dayalı katmanlı araştırma modelidir. Kullanılan su tutma terimleri için [FAO kök bölgesi su dengesi](https://www.fao.org/4/x0490e/x0490e0e.htm).

Saatlik kapanış eski depolar + yağış + sulama = yeni toprak ve yüzey depoları + derine süzülme + ET + parsel dışına akış olarak doğrulanır. Birim normalize hata 1e−7 mm'yi aşarsa sonuç yayımlanmaz. Hücre düzeyinde model VWC ve kök su açığı gösterilir. Saha kıyasında, izinli ve kesintisiz kök profili parselin alan ağırlıklı model durumuyla aynı takvim gününün sonu üzerinden karşılaştırılır. Bu karşılaştırma konuma göre bağımsız ölçüm yeterliliği veya kalibrasyon onayı taşımaz. Açıkça sentetik veya eski QA etiketi taşıyan kayıtlar alınmaz.

A ve B görünümleri ortak zaman çubuğu, kamera, seçili hücre ve doğu-batı kesitini paylaşır. Filiz bağlantısı arşiv kimliğini, hücreyi ve saati iletir. Filiz yetkili arşivden değeri yeniden üretir ve model kaynaklı saha kontrolünü gösterir. Güncel sınır değişirse arşiv açılır, güncel Filiz kontrolüne taşınmaz.

## Kayıt ve işletim

`GET|POST /api/v1/fields/:fieldId/physics-twin` ile kaynaklar ve çalışmalar açılır. Alt kayıttaki GET dondurulmuş girdiyi ve tekrar hesaplanan çıktıyı doğrular. İşletme RLS bağlamı, parsel ilişkisi ve yetki her istekte kontrol edilir. Aynı girdi özeti tek kayıt oluşturur. `0060_physics_twin` migration'ı ve yedek şemasının önceki sürümlerinden dönüş desteklenir.

Güncel yerel Windows paketi `outputs/AgroMax-OS-4D` klasöründedir. Yerel nem envanterinde uygun görünen dokuz kaydın kaynakları QA olarak tanımlıydı. Gerçek saha kabulü için bağımsız ölçüm ve eşlenmiş yağış/sulama kaydı gereklidir.

## Doğrulama

- Gerçek Mapzen örneğinde altı adet 30 m hesap hücresiyle iki 48 saatlik senaryo çalıştı. En büyük saatlik hata yaklaşık 9,04 × 10⁻¹⁴ mm oldu. Bu hesap sayısal kapanışı ölçer.
- Tek hücrenin bağımsız aritmetik referansı, eğimli arazi ve çukur, farklı hücre alanları, eksik yükselti ve derinlik eşleşmesi birim testleriyle sınandı. Özel DTM, izinli ölçüm, QA kaydının dışlanması, yeniden üretim ve yabancı işletme reddi izole PostgreSQL koşusunda geçti.
- 115 sunucu ve 246 ticari test geçti. Koşullu PostgreSQL karar hafızası testleri ayrıca çalıştırıldı. Sentetik görüntü işçisinin eğitim, deneme, tekrar çalışma ve geri alma akışı geçti. Tip kontrolü ile ticari ve üretim köprüsü derlemeleri tamamlandı.
- Son pakette 1440 px ve 390 px üzerinde iki plan, arşiv, yetki reddi ve Filiz sonucu doğrulandı. Windows uygulamasında Dijital İkiz sekmesinden 4D Fizik İkizi açılıp iki plan çalıştırıldı.
