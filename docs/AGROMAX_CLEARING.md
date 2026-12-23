# Bölüm 4.3 · Bölgesel Kaynak Takas

Çalışma alanı **Çalışma Alanları → Bölgesel Kaynak Takas** ve **Saha → Kaynak Takas** menülerindedir. İşletme sahibi/yöneticisi ayrı rıza verir ve seçili parselden bir ilan veya talep açar. Rıza değişince açık ilanlar kapanır, bekleyen rezervasyonlar iptal edilir. Tamamlanmış onay kaydı tarafların özel arşivinde tutulur. Tekrar rıza eski ilanı yayımlamaz.

## Hasat arzı ve gizlilik

2C parsel kârlılık raporunun düşük/yüksek verimleri veya 3.3 sabit tohumlu stratejinin hasat P10/P90 değerleri kg olarak yeniden hesaplanır. Model çalışma özeti doğrulanır. İlan miktarı alt tahminle sınırlanır. Kullanıcının girdiği hasat penceresi aynı model döneminde veya sonraki 120 gün içinde olmalıdır. Kayıtlı ürünle eşleşme kontrol edilir. Operatör kalite sınıfını ayrı kanıtla beyan eder. 3.1 kaydından alınan, güncel su stresi sinyali kalite sınıfına çevrilmez.

0,5° bölge ızgarası, ürün, kaynak ve UTC haftası üzerinden özet gruplanır. Kişinin kendi işletmesi hariç en az üç rızalı bağımsız işletme olmadığında grup görünmez. Miktar bantları kaynak türüne göre yuvarlanır. Kalite sınıfı ve 3.1 sinyali için ayrı üç işletme eşiği uygulanır. Depo, kota ve makine özetleri uygulanabilir kalan stoğu kullanır. Karşı tarafın işletme kimliği, parseli, koordinatları ve ham ölçümleri yanıt gövdesinde yer almaz.

## Kapasite ve rezervasyon

Hasat ve depo/silo kg, makine ve ekipman dakika, su kota hacmi litre olarak tutulur. Soğuk depo ve silo talebinin süre aralığı bütünüyle teklif aralığında kalır. Makine ve drone için daha önce ayrılan dakikaları kesmeyen tek aralık seçilir. Aynı varlığın çakışan ilanı kabul edilmez. 4.2 iç görev planı ile dış kapasite ilanı aynı envanter kalemini aynı aralıkta ayıramaz. Kota ilanı kaynak kimliği ve devredilebilirlik beyanı gerektirir.

Motor bölge, pencere, ürün, kalite, azami mesafe ve kalan miktar üzerinden tek öneri seçer. Ölçüt sırası karşılanan miktar, daha kısa mesafe ve kararlı kayıt sırasıdır. Tahmini mesafe ve girilmiş başlangıç mesafesine göre fark 20 km bantlarıyla gösterilir. Mesafe kuş uçuşudur. Eksik kalan miktar ekranda gösterilir. Rezervasyon sırasında teklif yeniden hesaplanır. Seri veritabanı işlemi stok ve zaman denetimlerini birlikte uygular. Aynı istemci anahtarı aynı rezervasyonu döndürür. Talep sahibi geçici ayırır ve sağlayıcı süresi dolmadan onaylar. Başlamış onaylı rezervasyonun kapasitesi iptalle yeniden açılamaz.

Gerçek ticaret, kota devrinin dış otorite onayı, nakliye rotası ve teslimat sahası kabulü pilotun açık başlıklarıdır. Windows paketi `outputs/AgroMax-OS-Takas-4.3` klasöründedir.

## Yerel kabul

- Sunucu paketi 115, ticari paket 253 test geçirdi. İki koşullu PostgreSQL testi ayrı koşuda geçti. Takas işlemlerinin PostgreSQL sınamasında iki alıcının eşzamanlı talebinden yalnızca biri kapasite ayırdı. Yabancı onay isteği reddedildi. Rızayı çekme ve yeniden açma eski ilanı havuza döndürmedi.
- 2C ve 3.3 raporlarından ayrı hasat ilanı oluşturuldu. 1440 ve 390 pikselde anonim eşleştirme akışı ve sağlayıcı onayı doğrulandı. Windows paketinin Saha sekmesinde ekran açıldı. 4D, Filo ve Sezon ekranlarıyla birlikte koşulan tarayıcı/Windows paketinde dokuz test geçti.
- Tip kontrolü, ticari paket, üretim köprüsü derlemesi ve sentetik görüntü işçisi toparlanma/eğitim/geri alma akışı geçti.
