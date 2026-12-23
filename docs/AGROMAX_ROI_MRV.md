# AgroMax · Bölüm 2C ROI ve Su/Karbon MRV

## Kullanım

**Dijital İkiz → Ekonomi → Bölge kârlılığı** çalışma alanında parselin tamamını veya kayıtlı bir yönetim bölgesi sürümünü seç. Dönemi ve para birimini belirle. Baz planı ve adayları aynı alan, dönem, fiyat seti ve bütçe sınırlarıyla karşılaştır. Satış fiyatı ve hasat için düşük, orta ve yüksek değerle kaynak kaydı gerekir.

**Saha → MRV raporları → Su ve karbon MRV** içinde aynı kapsamı aç. Su sayacını, uygulama hacmini, bölge hasadını, elektriği, dizeli, elementel azotu ve kullanılan katsayıları belge referanslarıyla gir. Reçete kayıtları seçilen bölgenin sulamasının tamamını kapsıyorsa, kaydedilmiş uygulama hacmini gerçekleşmelerden al. Sayaç çekimi için ayrı ölçüm gir.

Önizleme sonucu kaydetmeden incelemeye açar. Kayıt sırasında kaynaklar geri okunur. Girdi, sınır veya kaynak değişmişse önizleme yenilenmelidir. Kayıt defteri eski bölge sürümüyle yapılan raporları ve SHA‑256 özetlerini korur. Aynı girdi ve kaynaklar aynı raporu döndürür. PDF özetini, hesap satırlarını içeren CSV'yi veya kaynak manifestosunu içeren JSON'u indir. **Yeniden üret** kaydedilmiş girdiden aynı sonucu doğrular.

## Kârlılık ve girdi optimizasyonu

- Kayıtlı alan, hektar başına su, elementel N, elektrik, motorin ve diğer maliyetleri bölge toplamına çevirir. Her senaryoda hasat × fiyat geliri ile maliyet farkı modellenir. Baz plana göre ek maliyet pozitifse marj farkının bu ek maliyete oranı artımsal ROI olarak verilir. Başa baş fiyatı ve miktarı ayrıca hesaplanır.
- Kullanıcının sunduğu en fazla 12 seçenek taranır. Toplam su, N, elektrik, bütçe ve düşük hasat sınırları denetlenir. Uygun seçenekler arasında düşük ve orta marj, su, azot, enerji, yakıt ve maliyet karşılaştırılır. Her göstergede daha iyi bir seçenek varsa geride kalan seçenek ön listeye alınmaz. Risk öncelikli sıralama, düşük senaryo marjını en yüksek tutan seçeneği önce gösterir.
- Hasat ve fiyat aralıkları kayıtlı varsayımlardır. Doz-verim ilişkisi için kullanıcı saha denemesi, uzman hesabı veya ürün kaynağı bağlar. Sistem burada otomatik gübre dozu belirlemez. Bölgesel sulama fiziği, senaryo takvimi ve ekipman uygunluğu mevcut Su Dengesi, Bölge Ekonomisi ve Reçete akışlarında kalır.

## Su ve karbon envanteri

- **Su.** Uygulanan brüt su, sayaçla çekilen su ve tam tarih kapsamlı bölge modelinin toplam evapotranspirasyonu farklı göstergelerdir. Hasat verisi pozitifse su yoğunluğu gösterilir. Eşit süreli önceki sayaç dönemine göre fark, karşılaştırılan iki kaydın farkıdır. Karşılaştırma havza veya net tüketim tasarrufu iddiası taşımaz. [FAO AQUASTAT sulama suyu çekimi](https://www.fao.org/aquastat/en/data-analysis/irrig-water-use/irrig-water-withdrawal/)
- **Emisyon.** Elektrik, dizel, gübre üretimi ve uygulanan azotun doğrudan N₂O emisyonu hesaplanır. Doğrudan azot girdisine kg N₂O-N/kg N faktörü, 44/28 kütle dönüşümü ve kullanıcının belirttiği GWP100 sürümü uygulanır. Katsayı kaynağı ve sürümü kilitlenir. Bir kalem eksikse brüt toplam boş kalır ve bilinen kalemlerin alt toplamı görünür. Doğrudan N₂O hesabı dolaylı N₂O, artıklar, üre-kireç, arazi kullanım değişimi ve tam değer zincirini kapsamaz. [IPCC 2019, bölüm 11](https://www.ipcc-nggip.iges.or.jp/public/2019rf/pdf/4_Volume4/19R_V4_Ch11_Soils_N2O_CO2.pdf)
- **Toprak karbonu.** Organik C oranı, hacim ağırlığı, iri parça ve derinlikten stok hesaplanır. Tasarım, ölçüm yöntemi, derinlik ve örnek sayısı eşleşir ve tahmini toprak kütlesi farkı yüzde 1'i geçmezse gösterge stok değişimi hesaplanır. Bu eşik, uygulamanın eşlenik örnek taramasıdır. Eşdeğer toprak kütlesi çalışması veya belirsizlik analizi yerine geçmez. Stok değişimi brüt emisyon toplamına mahsup edilmez. [GHG Protocol arazi sektörü ve uzaklaştırmalar](https://ghgprotocol.org/land-sector-and-removals-guidance)

## Saklama ve kabul

`0054_roi_mrv_reports.sql` raporları işletme ve parsel kapsamındaki özel şemaya ekler. Bölgenin kayıtlı alanı ve sınır özeti, dönem, ölçümler, fiyatlar, katsayı sürümleri, kapsam içindeki Reçete gerçekleşmeleri ve varsa model ET referansı aynı manifestoda saklanır. Tarayıcı, kayıt veya indirme için mevcut işletme erişimini kullanır. Şema ve mantık aynı web ve Windows rotasında çalışır.

Saha kabulü için sayaç, laboratuvar, fatura, hasat ve bölge sınırı kayıtlarının bağımsız incelemesi gerekir. Yazılım kabulü kontrollü test kayıtlarına dayanır. Dış alıcı doğrulaması, rapor standardına tam uygunluk ve karbon kredisi değerlendirmeleri ayrı süreçlerdir.

### Yerel teslim

- Tip kontrolü, 115 sunucu testi ve 30 ilgili ticari/regresyon testi geçti.
- Nihai paketin sunucusunda 6 masaüstü ve mobil senaryo geçti. 2A Reçete ve 2B Hibrit Kalibrasyon tekrar doğrulandı. 2C akışı bölgeyi çizme, Reçete onayı ve gerçekleşmesi, ROI seçimi, eksik katsayı denetimi, kaydetme, PDF/CSV/JSON indirme, işletme izolasyonu, eski sınır arşivi ve yeniden üretimi kapsadı.
- Yeni Windows EXE, Qt WebEngine penceresinde hem Bölge Kârlılığı hem Su ve Karbon MRV ekranlarını açtı. Son paket `outputs/AgroMax-OS-Bolum-2C-Son` altında. Test çıktıları `data/roi-mrv-*` altında.
