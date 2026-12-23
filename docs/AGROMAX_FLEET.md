# Bölüm 4.2 · Filo İşletim Sistemi

**Saha → Filo İşletim Sistemi** ve **Çalışma Alanları → Filo İşletim Sistemi** aynı çalışma alanını açar. İşletme sahibi veya yöneticisi keşif drone’u, ilaçlama drone’u, traktör, otonom yer aracı ve pivot kaydedebilir. Kapasiteyi, hız ve harcama oranını, hava sınırlarını ve dolum/şarj/transfer sürelerini envantere gir. Pivot tek parsele bağlıdır. Hareketli araçlara isteğe bağlı parsel kapsamı atanabilir.

## Bir niyeti planlama

1. Hedefi, başlangıcı, son tarihe kadar kalan dakikayı, su ve sıvı bütçesini gir. Zaman çizelgesi Türkiye saatiyle gösterilir. Hava pencerelerinde rüzgâr m/sn ve saatlik yağış mm olarak girilir. Pencerelerin arasındaki boşluklar planlamaya kapalıdır.
2. Filo seçimini yap. Parsel sınırı, onaylı 2A reçete bölgesi, operatörce incelenmiş 3.2 keşif noktası veya doğrulanabilir 4.1 birikim hücresini hedefe ekle. Keşif ve 4D noktaları saha kontrolü işine bağlanır. 2A sulama hacmi onaylı kayıttan gelir. Bitki koruma sıvı miktarı operatör girdisidir. 2A görevleri onaylı reçete gününe bağlı kalır.
3. Sonuçta Gantt çizelgesini, dolum ve yol zamanlarını, aynı alanı paylaşan görevleri ve her işin su/sıvı/enerji dökümünü aç. Plan bulunamadığında iş ve kısıt kodu görüntülenir. Başlangıçta bütçenin tamamı yetersizse görev çizelgesi yayımlanmaz. Başarılı prova planı JSON olarak indirilir. 2A kaynakları kendi onaylı GeoJSON dışa aktarımına bağlanır.
4. Arıza, enerji düşüşü veya yağış/rüzgâr olayı simüle edilebilir. Olay zamanına kadar işlenen miktar çizelgenin süresine orantılı hesaplanır. Geçmiş dilimler korunur. Kalan iş, beş dakikalık prova beklemesiyle yeniden planlanır. Her hesap arşivde ebeveyn planına bağlı ayrı sürüm olarak açılır.

## Determinizm ve ayrım modeli

`agromax-fleet-rehearsal-v1` parsel sınırını, kaynak sürümlerini, araç envanterini, zaman dilimlerini ve kısıtları dondurur. Su, sıvı, iş hızı, debi, rezerv ve görev eşleştirme sınırları her turda denetlenir. Arama sonlu sayıda atama ve bölümleme dener. Geçerli bulunan seçenekler arasında son tamamlanma anı en erken olanı saklar. Arama tükenirse sonuç bu gerekçeyle işaretlenir. Bir kez başlayan yeniden planlamada aynı dakikadan itibaren yeni hava senaryosu denenebilir.

Aynı aracın turları birbirini dışlar. Enerji birimi başına ortak servis noktası sıralıdır. Çakışan tamponlu görev alanları eşzamanlı çalışamaz. Hareketli araçlar ortak transfer kaynağını sırayla kullanır. Sabit pivotlar, ayrı çalışma alanında diğer araçlarla eşzamanlı çalışabilir. Bu Web/Windows provasında güvenli ayrım alan ve zaman rezervasyonuyla ele alınır. Hassas rota, engel modeli ve fiziksel araçlarla icra güvenliği açık saha kabulüne tabidir.

`/api/v1/fleet` işletme üyeliği ve hesaplama yetkisini kontrol eder. Aynı manifest özeti arşivde tek kayıt oluşturur. Arşiv doğrulaması plan ve sonuç özetini ayrı kontrol eder. Eşzamanlı envanter güncellemeleri sürüm denetimiyle yönetilir. `0061_fleet_compiler` migration’ı ve önceki yedek şemasıyla uyum `commercial/operations/backup.ts` altında sürümlenir.

## Yerel kabul

- `outputs/AgroMax-OS-Filo-4.2` klasörü Windows EXE ve çalışma alanı paketidir. Yerel EXE’de **Saha → Filo İşletim Sistemi** üzerinden plan derlendi.
- 1440 px ve 390 px üzerinde envanter kaydetme, görev derleme, arıza sonrasında yeniden planlama, dışa aktarma ve yabancı işletme reddi geçti. Önceki ekranlarla birlikte 9 tarayıcı/Windows testi geçti.
- 115 sunucu ve 252 ticari test geçti. Koşullu testler, filo kaynaklarının izolasyonu ve diğer PostgreSQL regresyonları ayrı gerçek PostgreSQL çalıştırıcısında geçti. Envanter, ilk plan ve yeni sürümün ebeveyn bağı şifreli yedekten geri yüklendi. Görüntü işçisinin sentetik eğitim, toparlanma ve geri alma akışı geçti.
- Dört araçlı ve 12 hedefli tek izole örnekte planlama 76 ms ve arıza sonrası yeniden planlama 32 ms sürdü. Bu süreler saf model hesabıdır.
