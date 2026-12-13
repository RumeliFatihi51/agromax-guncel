# Filiz iş masası

Filiz iş masası seçili parseldeki güncel analizleri, kullanıcının taslaklarını, saha görev durumunu, rapor işlerini ve Tarla Zekâsı değerlendirmelerini gösterir. Alt menü işletme genelindeki günlük öncelikleri ve ortak su bütçesi karşılaştırmasını açar. Genel sohbet seçicisinde işletme kapsamı açıldığında dil sağlayıcısına yalnızca kullanıcının onayladığı soru ve sınırlı, hesap özeti doğrulanmış güncel kararlar gönderilir.

## Ekranlar ve işlemler

| Akış | Bağlantı |
| --- | --- |
| Uydu ve Architect | Seçili analizden görev taslağı. Kaynak analiz kimliği ve parsel sınırı görev kaydına taşınır. |
| Filiz ve ortak tarla kararı | Bazı saha kontrolü önerileri, sürümlü karar kimliğiyle taslağa taşınır. Onay anında güncellik yeniden denetlenir. |
| Saha | Onaylı görevin bekleyen ve tamamlanan durumları iş masasına döner. Saha işinin bağlamı plan ve gerçekleşen kayda dayanır. |
| Raporlar | Taslağın ve gerçek üretim durumunun takibi. Kaydedilmiş raporun seçili analizi ile parsel sürümü Filiz’de kaynak olarak açılır. |
| Tarla Zekâsı | Kullanıcı değerlendirme taslağını onaylar. Filiz sinyali parsel kilidi altında var olan kuyruğa eklenir. Birden fazla onay aynı bekleyen işi kullanabilir. İşçi sonucu yayımladığında kayıttan ilgili koşum açılır. |
| Sohbet | Model yetki kapsamında görev, rapor veya değerlendirme önerebilir. Rapor önerisi doğrulanmış kaynak analizine bağlanır. Kullanıcı ayrı adımda önizler ve onaylar. |

`GET /api/v1/assistant/work-desk?fieldId=…` yetkili parsel bilgilerini ve yalnızca çağıran kişinin taslaklarını döndürür. İşçi ve kaynak kayıtları işletme ve parsel üzerinden sorgulanır. Mevcut taslak oluşturma ve onay uçları kullanılır. `0036_filiz_assessments` mevcut işçi kuyruğuna `filiz_review` kaynak türünü ekler. `AGROMAX_FIELD_LEARNING_ENABLED=true` ve çalışan Terra/Tarla Zekâsı işçisi gerekir. Sonuç gecikebilir ve kuyrukta olduğu sürece sırada görünür.

## Açık kabul işleri

Canlı dil modeliyle sohbet ve fotoğraf birlikte sınanmalı. Bildirimlerin uzun süreli işletim kabulü ve gerçek saha sezonlarında tarımsal karar kalitesi açık. Derin işlem kapsamı saha görevi, rapor ve değerlendirme akışlarından başlar. Ekim, gübre, finans, fiziksel cihaz ve tüm menü işlemleri için aynı derinlikte uçtan uca araç kapsamı ayrı iş olarak kalır. Arka plan bağımlılıklarına tüm modüllerden otomatik yeniden planlama entegrasyonu aşamalı genişletilir.

## Yerel kabul

113 sunucu ve 203 ticari test, tip denetimi ve iki derleme geçti. Masaüstü ve mobil, taslağı yeniden açma ve onay sonrası kuyruğu görme akışını geçti. Ortak karar bağlantısı her iki boyutta çalıştı. Yeni paketin Windows WebEngine penceresi, izole çalışma alanıyla Filiz panelini ve iş masasını açtı. Gerçek işçinin kuyruğu tüketip değerlendirme yayımlaması ayrı veritabanı testinde doğrulandı.

Yerel paket `outputs/AgroMax-OS-Filiz/AgroMax OS.exe`. Ekran görüntüleri `outputs/filiz-work-desk` altında. Windows, yanındaki `desktop` ve `workspace` klasörlerini kullanır.
