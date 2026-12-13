# AgroMax OS

AgroMax OS; parsel yönetimi, uydu analizi, 3D arazi incelemesi, Tarla Zekâsı, Dijital İkiz, Saha operasyonları ve Filiz'i tek Windows çalışma alanında toplar.

## Windows kurulumu

1. [GitHub Releases](https://github.com/RumeliFatihi51/agromax-guncel/releases) üzerinden Windows x64 kurulum dosyasını indir ve çalıştır. Taşınabilir dağıtım için ZIP'i çıkar ve içindeki **AgroMax OS.exe** dosyasını aç.
2. **Misafir** olarak giriş yap ve **Örnek · Tekirdağ Buğday** parselini seç. Eğitim işletmesi örnek sezon, analiz, saha, maliyet ve rapor kayıtlarıyla gelir.
3. Taşınabilir sürümü başka bilgisayara aktarırken klasörün tamamını kopyala. Kendi kayıtların Windows kullanıcı profilinde bulunur.

Uygulama kendi hizmetini otomatik başlatır. Normal kullanımda Node.js, terminal ve ayrı sunucu komutu gerekmez. 3D uçuş provası Python 3.12 ve prova çalışma zamanı gerektirir. Canlı sağlayıcı entegrasyonları geçerli bağlantı yapılandırmasına bağlıdır.

## Ürün ve teknik belgeler

- [Windows mimarisi ve paketleme](docs/AGROMAX_DESKTOP.md)
- [Ürün kapsamı](docs/PRODUCT_AUDIT.md)
- [Yerel doğrulama ve açık kabul kalemleri](docs/AGROMAX_LOCAL_ACCEPTANCE_AUDIT_2026-12-03.md)
- [Araştırma ve Terra Brain](docs/TERRA_BRAIN.md)
- [Uydu kaynakları](docs/SATELLITE.md)
- [Uçuş planı ve QGroundControl](docs/QGROUND_CONTROL_PLAN.md)
- [Kodla çalışmak için geliştirici rehberi](docs/ARCHITECTURE.md)

Örnek veri ve şema başlangıç malzemeleri `demo/` ve `commercial/db/migrations/` altında bulunur. Sağlayıcı yapılandırma şablonu `.env.example` dosyasındadır.
