# AgroMax · Kademe 5 ortak saha kararı ve izlenebilirlik

15 Aralık 2026. İlk uçtan uca akış, Kademe 4’teki su durumu değerlendirmesini ölçüm, saha kontrolü ve sonuç kaydıyla birleştirir.

## Kullanıcı akışı

1. Filiz’de parseli seç ve **Saha kontrolünü başlat**. İstenen ölçüm, parsel sınırı, kullanılan kaynaklar ve değerlendirme sürümü saklanır.
2. Bağlı nem sensöründen yeni kayıt bekle veya Dijital İkiz’deki mevcut **Toprak nemi ölçümü** formundan cihazı, konumu, tarihi ve değeri kaydet. Tam kök profili ya da toprak profili gerekiyorsa Araştırma’dan uygun veriyi yükle.
3. Kontrol ekranında uygun ölçümü seç, varsa saha notunu ekle ve **Sonucu kaydet**. Önceki öneri, yeni öneri ve değişen veri durumları birlikte görünür. Ölçüm sonucu öneriyi değiştirmediyse bu da kayıt altına alınır.
4. Aynı kontrolü Filiz, Dijital İkiz, Araştırma veya Saha’da aç. Tüm ekranlar aynı hesap ve kayıt sözleşmesini kullanır. Sonraki okumalar, tamamlanmış kontrolün önceki ve sonraki değerlendirmesini değiştirmez.

## Sözleşme

- `GET /api/v1/fields/:id/data-guidance` mevcut değerlendirmeyi verir. `GET /api/v1/fields/:id/data-guidance/follow-ups` aynı değerlendirmeyi açık ve geçmiş kontrollerle getirir. Tek bir kontrolün kaydında önceki ve sonraki anlık görüntüler, kullanılan ölçümün kaynağı ve özeti, güncellenen kanıt durumları ve varsa karşılaştırılabilir su açığı farkı korunur.
- Değerlendirme sürümü, arayüz dilinden bağımsız olarak yöntem, gün, geometri, veri kaynağı ve veri sürümünden hesaplanır. Tarihsiz veya sınırı eşleşmeyen ölçüm güncel karara alınmaz. Bir noktadan alınan nem değeri tüm kök bölgesi için kullanılmaz. Arşivdeki açıklamalar kaydın oluşturulduğu dilde saklanır.
- `0052_field_guidance_followups.sql` işletme ve parsel bağını veritabanında zorunlu tutar. Yazma işlemi yetki ve parsel sınırını tekrar kontrol eder. Aynı başlangıç yeniden gönderildiğinde aynı kontrol döner. Tamamlama tek bir ölçüm sürümüne bağlanır. Sınır güncellenince geçmiş kontrol okunabilir ve yeni kontrol güncel sınırla açılır.

## Kabul

- Windows paketinin başlatıcısı ve yerel API’siyle 1440 ve 390 pikselde tarayıcı akışı geçti. Sensör kaydı ve manuel nem ölçümü ayrı ayrı kullanıldı. İki dil ve dört ekran aynı değerlendirme sürümünü gösterdi. Tekrarlanan kayıt, yabancı işletme, farklı ölçüm özeti ve parsel sınırı değişikliği doğrulandı.
- Aynı tarayıcı akışı izole PostgreSQL 17 bağlantısıyla da geçti. Sınırlı bir veritabanı rolü kendi işletmesinin iki kontrolünü okudu. İşletme bağlamı boşken ve başka işletme bağlamında sorgu sıfır satır döndürdü.
- Tip kontrolü, Windows derlemesi ve ilgili sekiz sunucu testi geçti. Tarayıcı akışı izole bir loopback sunucusunda `AGROMAX_GUIDANCE_TEST_ORIGIN` ayarlanarak `node scripts/check-field-follow-ups.mjs` ile tekrar çalıştırılabilir.
- Gerçek sensör donanımı, üretim bulut deposu ve uzun süreli yük kabulü Kademe 3’te açık. Bu akıştaki modeller ve öneriler sulama kararının ilk kabul kapsamını oluşturur. [Kademe 3 kabul kaydı](AGROMAX_FIELD_DATA_STAGE_3.md)
