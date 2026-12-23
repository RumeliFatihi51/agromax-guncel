# 6.2 · Bitki sağlığı gözlem ekranı

Çalışma Alanları veya Tarlalar → Salgın ve Zararlı Radarı

## Kapsam

Gözlemler sayfası yalnızca seçili parselin sınırını gösterir. Kayıt sayıları hastalık olasılığı veya yayılma tahmini değildir. Sistem tanı koymaz, tedavi planlamaz ve cihaza komut göndermez.

İşletme yöneticisi bir saha raporunun numarasını ve sonucunu girip uzman raporunu kontrol ettiğini beyan eder. Belge numarasının gerçekliği harici bir otorite tarafından doğrulanmaz. Aynı sınır ve belge numarası ikinci kez kaydedilemez. Yerel sayaçlar son 50 kayıtla sınırlıdır. Örnek parsellerde gerçek kayıt girişi kapalıdır. Örnek rapor ve saatlik hava provası yalnızca tarayıcı belleğindedir.

## Paylaşım ve gizlilik

- Kayıt varsayılan olarak işletmeye özeldir. Anonim rapora katılım için 3.1 işletme izni, güncel eşleşme ve kayda özel seçim birlikte gereklidir.
- Son dört tamamlanmış UTC haftası ayrı değerlendirilir. Aynı hafta ve kategoride her işletme bir kez sayılır. İzleyenin işletmesi hariç tutulur. Altıdan az başka işletme varsa satır yayımlanmaz. Paylaşılan alanlar hafta başlangıcı, genel kategori ve işletme sayı aralığıdır.
- Su stresine ait 3.1 sonuçları bitki sağlığı raporu yerine kullanılmaz. Yalnızca grup ve izin sürümü kullanılır. İzin kapatıldığında sonraki sorgular bu işletmeyi dışlar. Yeniden açılması eski sürümdeki katılımı canlandırmaz.
- Kapsam değişmiş, silinmiş veya örnek parseller dışlanır. 5.000 kayıt sınırı aşılırsa eksik örnekle raporlama yapılmaz.
- Kooperatifte yalnızca kullanıcının üyesi olduğu işletmelerin yerel kayıtları değerlendirilir. Son yedi günün en son olumsuz gözlemi inceleme işareti ekler. Bölgesel anonim rapor hiçbir komşunun satırına işaret koymaz.
- Filiz'e seçili parselin son yerel kayıt türü ve zamanı iletilir. 2A düzenlenebilir saha kontrolü formunu açar. 3.2 aynı parselin keşif ekranına gider.

## Hava takibi

Sağlayıcıdan gelen sıcaklık, bağıl nem ve rüzgâr ayrı görünümde sunulur. Zaman çubuğu içinde bulunulan saatten 72 saat sonrasına kadardır. Eksik saatler boş bırakılır. Prova verisi seçilince sağlayıcı değerleriyle birleştirilmez.

## Teknik kayıt

Migration 0074_health_watch.sql işletme kapsamlı health_checks tablosu ile RLS politikalarını oluşturur. Yerel kayıtlar GET ve POST /api/v1/fields/{id}/health-watch üzerinden işlenir. Hava görünümü aynı yolun /weather alt ucunu kullanır.

Testler commercial/field-learning/health-watch.test.ts ve e2e/health-watch.spec.ts dosyalarındadır. Bölgesel tarayıcı testi ayrı test ortamında AGROMAX_REGIONAL_BROWSER=1 seçeneğiyle çalışır.

