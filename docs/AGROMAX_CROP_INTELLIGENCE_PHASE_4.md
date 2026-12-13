# AgroMax · Tarla Zekâsı dördüncü aşama

## Tarla ve saha akışı

1. **Architect → Tarla Zekâsı → Bölge dijital ikizi** altında bir parsel bölgesi seç. Dane mısır, ayçiçeği ve araştırma amaçlı kışlık buğday profilleri ürün kaydıyla eşleştirilir.
2. **Su dengesi için sezon aç**. Ekim, gelişme, tam örtü, olgunlaşma ve sezon bitiş günlerini kaynağıyla gir. Sezon kayıt tarihlerini ve ürün katsayılarını saklar. Kök derinliğini ve toprak kapasitesini ölçümden ekle. Hava ve sulama günü eksikse açıkça gösterilir. Belgelenmiş sıfır sulama geçerli girdidir.
3. **Ürün araştırması** içinden su açığı, günün evresi, kapsam ve eksik ölçümü gör. İki sulama seçeneğini aynı toprak ve tahminle karşılaştır. İsteğe bağlı arama, izin verilen günler, su sınırı ve girilen gider bütçesinde seçenek üretir. Analiz enerji veya işçilik tutarını varsaymaz. Karşılaştırmayı kaydet, geçmişte aynı girdilerle yeniden aç ve JSON olarak indir.
4. Güncel hesap uygun görürse bir kök nemi kontrolünü Saha takvimine ekle. Görev aynı bölge, sezon ve hesap sürümüne geri döner. Aynı gün için aynı bölgede tekrar gönderim tek kayıt oluşturur.
5. Ana Sayfa, Parseller ve anlaşılır analiz, Architect ve 3D Saha Stüdyosu, Dijital İkiz ve Senaryolar, Ekonomi, Araştırma, Hava, Saha ve Filiz, uygun güncel parsel için ortak su özeti kullanır. Filiz kaynak listesinde sayısal sonuç kaydedilmiş hesap kimliğine bağlıdır. Bitki fotoğrafı ve uçuş ekranları bilgilendirme amacıyla aynı parsel bağlamına erişir.
6. Önceki buğday pilotu ve tarife, pompa, uygulama ve maliyet kayıtları kendi hesap yöntemiyle devam eder. **Ürün kanıtı** aynı gün ve derinlikte eşleşen gerçek sulama ve ölçüm kayıtlarının arşivini açar.

## Bağımsız sınama

- Bir işletme yöneticisi **Ürün araştırması ve bağımsız sınama** bölümünde ürün, ileriye dönük tarih aralığı, çalışma kapsamı, örnekleme yöntemi ve uzman hata eşiklerini kilitler. Kalibrasyon geçmiş sezonlardan, sınama daha yeni sezonlardan yapılır. Aynı parsel ve coğrafi blok iki kola ayrılamaz ve arada en az 2 km bırakılır.
- Kalibrasyon yerel ET çarpanını 0,85–1,15 aralığında 0,025 adımlarla inceler. Yerel fiziksel girdiler ve gün sonu tam kök hesabı kullanılır. Bir ölçüm gününde birden fazla uygun anket varsa kayıt sınamaya alınmaz. Ayrılmış coğrafyada referans yöntemden iyileşme göstermeyen aday dondurulmaz. Başarısız denemeler de arşivde saklanır.
- İşçi, dondurulmuş adayın 1, 3 ve 7 günlük gölge tahminlerini tarihli kaynaklarla saklar. Tahmin günün sonunda 1 gün sayılır. Kayıt anından sonra gelen hava veya saha verisi eski tahmini değiştirmez. Kök ölçümü gün sonunda, aynı noktalardan ve aynı derinliklerde alınır. İleri sınamada tahmin penceresinin gerçekleşen sulaması sıfır olmalıdır. Sulama içeren araştırma seçenekleri ayrı senaryo ekranında karşılaştırılır.
- Aynı tahminler fiziksel model ve son ölçümü sabit tutan referansla karşılaştırılır. Rapor MAE, yanlılık, RMSE, coğrafi kapsam, iki referansa göre fark, alt grup hataları, güncel hata değişimi ve kaynak düzeltmelerini gösterir. Rapor sürümü ve sıralı kanıt sayfaları indirilebilir.
- ET₀ ±%10 duyarlılığı ayrı saklanır. Çalışma yeterli kanıt biriktirirse %80 hedefli belirsizlik aralığının bağımsız kapsamı ayrıca raporlanır. Bu aralığı değerlendirmek için ilk sezonun ayrı coğrafi gruplarında ölçülen hata, sonraki sezon ve başka gruplardaki tahminlerle karşılaştırılır.
- Araştırma onayı için her ufukta en az 50 eşleşme, iki ileri sezon, 10 parsel-sezon ve en az beş ayrı coğrafi blok gerekir. Sınama, iki referansa göre iyileşme, alt grup ve önceden kaydedilen hata sınırlarını da geçer. Yetkili araştırma kararı rapor sürümüne bağlanır. Ürün araştırması sulama uygulaması veya cihaz komutu üretmez.

## Kurulum ve kabul

Yerel AgroMax veritabanında `0030_learning_crop_intelligence` migration'ı kullanılır. Araştırma, `AGROMAX_FIELD_LEARNING_ENABLED=true` ayarıyla mevcut çalışma alanlarına açılır. Sürekli işleme, var olan Terra Brain işçisindeki işletme kapsamı ve bağlantıyla çalışır. Arşiv ve doğrulama API'leri `/api/v1/field-learning/crop-intelligence` ve `/api/v1/fields/:id/learning/crop-intelligence` yollarındadır.

Sabit bir ölçülmüş kök profili, kayıtlı etkin yağış ve kullanıcının gözlemlediği evre tarihleri kullanılır. Adaylar gölge araştırma durumundadır. Gerçek bağımsız saha kabulü iki ileri sezonun ölçümlenmesini ve uzman incelemesini gerektirir. İzole kabul kayıtları testleri çalıştırır ve çiftçi verisine eklenmez. Kışlık buğdayın araştırma profili donmuş toprak koşullarında su sonucu çıkarmaz.

Yöntem kaynakları [FAO‑56 bitki katsayıları](https://www.fao.org/4/x0490e/x0490e0b.htm) ve [FAO‑56 kök bölgesi su dengesi](https://www.fao.org/4/x0490e/x0490e0e.htm).

## Yerel kabul kaydı

| Önceki teslim | Bu aşamada yeniden sınanan zincir |
| --- | --- |
| Bölge dijital ikizi | Parsel, harita sınırı, ölçüm kabulü, veri boşluğu ve önceki sürümün arşivden açılması |
| Neden analizi | Karar kanıtı, saha kontrolü ve ekonomi paketine geçiş |
| Bölge ekonomisi | Tarife, su hesabı, plan karşılaştırma, saha takvimi, arşiv ve kanıt indirme |
| Ürün araştırması | Ürün evreleri, kaynak kapsamı, A/B hesabı ve arşiv, Saha görevi, çapraz sekme özeti, Filiz kaynakları, kalibrasyon ve sonraki ölçüm |

Windows, masaüstü ve mobil kontrolleri ayrı yerel çalışma alanında gerçekleştirildi. Erken kabul verileri ve bağımsız saha incelemesi farklı kullanım amaçlarına sahiptir.
