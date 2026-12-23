# AgroMax · Bölüm 2B Hibrit Kalibrasyon

## Kullanım

Architect → Tarla Zekâsı → Bölge dijital ikizi içinde ürün profili ve sezon takvimi açılır. **Ürün araştırması → Hibrit kalibrasyon** kartı veri yeterliliğini, aday katsayıları ve doğrulama hatalarını gösterir. Dijital İkiz → Tarla bağlamı ve araçlar → Hibrit kalibrasyonu aç bağlantısı aynı bölge ve sezonu açar. Desteklenen araştırma profilleri dane mısır, ayçiçeği ve kışlık buğdaydır.

1. Bölge içinde ölçülmüş toprak profili, günlük meteoroloji ve günlük sulamayı kaydet. Sulama yapılmamış gün ayrı bir 0 kaydıdır.
2. Aynı yöntem ve derinlikle en az üç noktada gün sonu nem ölçümü kaydet. Aday öğrenimi için ölçüm pencerelerinin 1–7 günü kapsaması, çakışmaması ve gerekli günlük kayıtların tam olması gerekir.
3. Aynı yerde ve yöntemle farklı günlerde ölçülen tarla kapasitesi, solma noktası ve kök derinliği kayıtlarıyla kapasite ve büyüme denemesi açılır.
4. Ölçüm eklendiğinde, değiştirildiğinde veya geri çekildiğinde mevcut bölge hesabı yeni veriyle oluşturulur. Eski sonuç, **Arşiv → Hesap geçmişi** üzerinden okunabilir, JSON olarak indirilebilir ve dondurulan girdilerle tekrar hesaplanabilir.

## Yöntem ve kapsam

- **Kc.** FAO‑56 su dengesi korunur. Kc eğrisinin üç referans noktası yüzde 85–115 aralığında sınırlı aramayla uyarlanır. İlgili evre yeterli kanıt taşıyorsa katsayısı öğrenilebilir. Öğrenme ve son sınama, aynı bölgeye ait daha erken ve daha geç, çakışmayan ölçüm pencerelerine ayrılır. En az 6 öğrenme ve 3 sınama penceresi gerekir. Ayarlanacak her katsayı için en az 4 öğrenme ve 2 sınama penceresi aranır. Aday hem fiziksel modele hem son ölçümü sabit tutan modele karşı iyileşmeli. Sistematik hata ve evre bazlı gerileme de kontrol edilir. Bu geriye dönük yerel sınama, bağımsız tarla performansı yerine geçmez. [FAO‑56 bitki katsayısı](https://www.fao.org/4/X0490E/x0490e0a.htm)
- **Kapasite ve kök gelişimi.** Aynı nokta ve yöntemle alınmış en az beş ayrı tarih gerekir. Eğitim bölümünden tipik kullanılabilir su kapasitesi ve dayanıklı kök derinliği eğimi tahmin edilir. Son tarihler şahit olarak ayrılır. Eski bir kök ölçümünden yedi günden ileri derinlik türetilmez. İki tahmin de yeterliyse etkin kök hacmindeki su rezervi mm olarak hesaplanır.
- **1, 3 ve 7 gün.** Sınırlı aday, yeterli hava tahmini ve önceki güne ait tam nem profiliyle mevcut FAO‑56 sonucunun yanında gösterilir. Ek sulama sıfır olarak varsayılır. Gelecekte büyüyen kökün alt katmandan getireceği su ölçülmediği için aday su dengesi bugünkü ölçülmüş kök derinliğini kullanır. Bu bir olasılık aralığı veya uygulama reçetesi değildir. [FAO‑56 su dengesi ve kök derinliği](https://www.fao.org/4/X0490E/x0490e0e.htm)
- **Uydu ve hasat.** Aynı sınır sürümünde yeterli ortak piksel taşıyan uydu kayıtları ve aynı parsel-sezonun bildirilen hasat kayıtları kaynak özetleriyle saklanır. Hasat miktarı parsel kapsamındadır. Bu iki kaynak araştırma sonucunu yorumlamada kullanılır. Doğrudan Kc, kök derinliği veya toprak kapasitesi etiketi için bağımsız saha eşlemesi gerekir.
- **Sürüm ve erişim.** `zone-hybrid-fao56-v1` yönteminin raporu mevcut bölge değerlendirmesinde saklanır. Tekrar gelen aynı veri aynı değerlendirmeyi kullanır. Kaynak düzeltmeleri ve geri çekme yeni sonuç üretir. Kesim zamanı, işletme, parsel sınırı, bölge, sezon ve kaynak özetleri arşivde kalır. Aday modeli mevcut karar ve Reçete akışı yerine yetkilendirmek için ayrı bağımsız saha çalışması ve uzman kararı gerekir.

## Yazılım kabulü

İzole testler etiketli kontrollü kayıtlarla yürütülür. Gerçek tarla doğruluğu için bağımsız parsel, sezon, tam nem profili, karşılaştırılabilir kök derinliği/laboratuvar ölçümü ve hasat kaydı gerekir.

- Tip kontrolü ve 115 sunucu testi geçti. Bilimsel çekirdek, ürün araştırması ve işçi için 14 test, bölge modeli ve API için 14 test geçti.
- Paketlenen sunucuda masaüstü ve mobil kabul zinciri, 18 nem anketiyle aday Kc'nin oluşmasını, 7 günlük veri eksiğinde tahminin durmasını, kaynak geri çekildikten sonra yeniden hesaplamayı, önceki sonucu yeniden üretmeyi ve diğer işletmenin erişimini reddetmeyi doğruladı. Reçete regresyonları ve mevcut ürün araştırması geçişleri iki boyutta ayrıca geçti.
- Windows paketi `outputs/AgroMax-OS-Bolum-2B-Hibrit` altında. Yerel Qt WebEngine, Hibrit Kalibrasyon ekranını ve sayısal kartları açtı. Test çıktıları `data/hybrid-*` altında tutuldu.
