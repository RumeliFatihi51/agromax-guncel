# 6.4 · Menşe pasaportu ve QR

## Kullanım

Çalışma Alanları → Menşe Pasaportları & QR. Satıcı, B2B → Sipariş & Emanet içinde teslimatın üzerindeki menşe düğmesinden de açabilir. Bir teslimatın net ağırlığı brüt ve dara farkına eşit olmalı. Kabul edilmiş kg veya ton fişi, doğrulanmış satıcı, güncel ve paylaşımı açık 5A pasaportu gerekir. Donmuş bir uyuşmazlık varsa yayın durur. Aynı fişin ikinci kaydı reddedilir.

5B sözleşmesinde bağlı parsel varsa değiştirilmez. Spot partilerde parsel bağı, çeşit ve gerçek hasat tarihi satıcı beyanıdır. 2A bekleme günü, onaylanan uygulamada kayda alınmışsa tamamlanan bölgelerde hasat tarihine göre karşılaştırılır. Boş değer sıfır sayılmaz. Sonuç laboratuvar kalıntı analizi anlamına gelmez.

## Yayın sınırı

QR bir URL içerir. Telefonda tarama için AGROMAX_ORIGIN_PUBLIC_URL, aynı kayıtların yetkili sunucusuna giden HTTPS kökü olmalı. Sadece URL değiştirmek yerel veritabanını internete taşımaz. Adresi yapılandırmadan basılmış yerel etiketleri dağıtmayın. Tarama için bağlantı gerekir. URL kayıt ve SHA-256 özetini birlikte taşır. Sunucu kanıtları tekrar okur. Birebir kopyalanmış geçerli bir etiketin başka bir fiziksel torbaya yapıştırıldığını bu yöntem ayırt edemez.

Yayın onayı ton başına özet ve genelleştirilmiş yüzeyi kapsar. 5A birinci kademede bu iki içerik de kapalıdır. Ham MRV, geometri, taraflar, belgeler, finans ve işletme kimlikleri tüketici sayfasına gönderilmez. MRV dönemi hasadı kapsamalıdır. 4D kayıtları varsa 5×5 göreli yükseklik sınıfları izometrik gösterilir. Kayıt eksikse yüzey üretilmez.

Gizle geri alınabilir. Geri çağır kalıcıdır. Paylaşım kapatılırsa çevrimiçi doğrulama veri vermez. Önceden indirilmiş dosyalar ve basılmış kartlar geri alınamaz. Kaynak özeti değişmişse eski kod geçersiz olur. Yeni bir sürüm oluşturma akışı yoktur.

## Depolama

0076_origins.sql bağımsız parti tablosu ve satır politikalarını kurar. 5C kabul fişi başına tek kayıt vardır. 5A denetim izine durum geçişleri eklenir. Yedek biçimi commercial-snapshot-origin-v1, önceki integrity-v1 geri yüklemelerini destekler.
