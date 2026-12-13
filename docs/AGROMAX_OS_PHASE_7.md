# AgroMax OS · Aşama 7 · Dinamik Dijital İkiz, Senaryolar ve Maliyet

## Çiftçinin kullanacağı akış

1. **Dijital İkiz** güncel parseli, modeli başlatan kök bölgesi açığını, ölçüm derinliğini, hava sürümünü ve erişilebilen son saha ölçümünü birlikte gösterir. Discovery Engine’in sahada önerdiği kontrole doğrudan bağlantı verir. Ölçümlü bölge ikizleri ilgili Tarla Zekâsı görünümünden açılır.
2. **Senaryolar** ortak başlangıç koşulunda 3, 5 veya 7 günlük bir araştırma koşumu saklar. Referans takvim, sulamasız durum, kullanıcının özel planı, uygun günlerde tek uygulama ve mümkün olduğunda ikiye bölünmüş uygulama sınanır. Kullanıcı kendi referans takvimini girebilir. Boş bırakıldığında dondurulmuş model takvimi kullanılır.
3. **Maliyet** aynı koşumun su, elektrik, işçilik, hazırlık, çalışma süresi ve fiyat duyarlılığını açar. Su kotası, üst fiyatla bütçe, uygulama günü, azami pompa zamanı ve en çok kabul edilecek stres günü sınanır. Tarifesiz koşumda gider alanları boş kalır.
4. **Filiz** açık koşumun kimliğini kullanır. Saklanmış uygulama takvimini, referansa göre su, stres ve gider farkını ve ilgili saha kontrolünü açıklar. Kaynakları gösteren sayısal özet dil sağlayıcısından bağımsız hazırlanır.
5. **Sonradan gelen ölçüm** aynı sınır, sezon ve tam kök profiliyle eşleştiğinde gerçekleşen takvime uyan seçeneğin model hatası görünür. Ölçüm ve sulama kaydının kaynak özetleri saklanır. Düzeltmeler önceki arşivi korur.

## Yöntem ve veri sınırları

- `agromax-dynamic-water-twin-v1`, doğrulanmış ortak karar kaydının dondurulmuş FAO‑56 başlangıcını kullanır. Profil, ikiz ve maliyet sonuçları bütün parsel ölçeğindedir. Hedef ve kontrol bölgelerinin ayrı kök profili gerektiren hesapları mevcut bölge motorunda yürütülür.
- Her aday referans, kuru ve yağışlı varsayımlar altında aynı profilden çalışır. Günlük su kütlesi dengesi toleransı 1e−6 mm’dir. Duyarlılık gölgesi seçilen varsayımların min–maks aralığıdır. Kaynaklar oturum ve parsel kapsamında doğrulanır. [FAO‑56 kök bölgesi su dengesi](https://www.fao.org/4/x0490e/x0490e0e.htm)
- Önce kısıtları geçen adaylar seçilir. Su, yüksek fiyat maliyeti, stres ve sızmada başka bir adayın tümüyle geçtiği seçenekler öneri havuzundan çıkar. Kalan adaylar çiftçinin önceliğine göre değerlendirilir. Öneri, referansla farkı ve artan stres veya sızma gibi ödünleşimi gösterir.
- Bugüne ait kaynak çelişkisi, geçersiz başlangıç, eksik hava günü veya değişmiş parsel sınırı ayrı durum verir. Arşiv örnekleri sentetik işaretiyle açılır. Kapasite ve maliyet hesabı varsayımlarını sahada doğrulamak gerekir.
- Ölçüm, koşumdan sonra alınmış ve tamamlanmış bir günlük döneme ait olmalıdır. Eşleştirmede mevcut sulama kaydı tüm günleri kapsar. Belgeli sıfır geçerli değerdir. Model ile örtü sinyalinin farklı ölçekleri korunur.
- Trakya kışlık buğday su dengesi araştırma kapsamıdır. Gübre dozu, ekim tarihi, verim ve gelir etkisi için ayrı kalibre ürün modelleri ve bağımsız örnekler gerekir. Canlı sağlayıcı, gerçek saha başarısı ve üretim kabulü ayrıdır.

## Sürüm, API ve arşiv

`0032_dynamic_twin` iki kiracı kapsamlı tablo ekler. Koşumun manifesti ve çıktısı ayrı SHA‑256 özetleri taşır. Aynı kapsam ve girdiler aynı koşuma gider. `/api/v1/fields/:field/learning/dynamic-twin` durum, arşiv ve hesap başlangıcını sunar. `/:run` sürümlü sonucu getirir. Araştırma çıktısı JSON olarak indirilebilir. İşçi, son 30 gündeki 64 gerçek koşum için gözlem eşleşmelerini düzenli taramada ve yeni kaynak işleminde sürümler. Arşiv ve eski şema geri yükleme yolu yedek akışına dahildir.

## Yerel kabul · 29 Kasım 2026

Tip denetimi, klasik ve ticari üretim derlemeleri, 101 sunucu ve 195 ticari test geçti. Son kaynak geçersizleştirme değişikliği hedefli testte yeniden görüldü. Playwright Chromium masaüstü ve mobil profillerinde koşum aynı kimlikle Senaryolar, Maliyet, Dijital İkiz ve Filiz’de açıldı. Paketlenmiş Windows Qt WebEngine de yalıtılmış işletmede ikiz ekranını açtı. Veri ve doğrulama, canlı saha kabulünden ayrı olan izole test kayıtlarıyla yapıldı.

Yerel Windows paketi `outputs/AgroMax-OS-Phase7/AgroMax OS.exe` yolundadır. Aşama 8 için başlangıç kimlikleri parsel, sınır özeti, sezon, uydu araştırması ve model koşumudur. 3B çalışmada parsel düzeyi model çıktıları aynı ölçeğiyle gösterilebilir. Piksel veya alt bölge değerleri ölçümlü bölge ve raster kaynaklarıyla ayrıca doğrulanmalıdır.
