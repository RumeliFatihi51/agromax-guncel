# AgroMax PostgreSQL 17

## Mevcut veritabanını yükseltme

0067 ve 0068 eklemeli migration'lardır. Önce yedeği alın ve bir kopyada standart `npm run db:migrate` girişini çalıştırın. `commercial/db/seed/catalog-audit.sql` her tablonun RLS, FK, CHECK, indeks ve trigger envanterini verir. `verification.sql` yetim kayıtları, denetim zinciri bağlantılarını, emanet defterini ve fiyat gruplarının gizlilik eşiğini denetler. Veriyi silmeden geçmiş hataları gözden geçirebilmek için ilave FK/CHECK kuralları önce yeni yazımlara uygulanır. `validate.sql` geçmiş satırları da doğrular. [PostgreSQL 17 ALTER TABLE](https://www.postgresql.org/docs/17/sql-altertable.html)

`trade.escrow_reconciliation` emanet olaylarını çift taraflı hareketlerden yeniden toplar. Ertelenmiş kısıtlar hem olay ve defter kayıtlarının aynı işlemde yazılmasını sağlar hem de tutarsız kapanışı reddeder. 5C reçete maliyeti kendi kapanış olayına, eski 5B maliyeti kendi teslimatına bağlanır. 5A/5C denetim zincirlerinin özet hesaplaması mevcut uygulama kodunda kalır. SQL değişiklik veya silmeyi ve yeni zincir bağlantısının kopmasını engeller.

RLS'li özel şemalar uygulamanın mevcut işlem kapsamını kullanır. Sensör kimlik doğrulaması, eski kayıtlar ve bazı ortak hizmet sorguları kapsamı uygulama uçlarında doğrular. Uygulama bağlantısı doğrudan son kullanıcılara açılmaz. RLS ve servis rolleri bir üretim kopyasında ayrı ayrı denenmelidir. [PostgreSQL 17 Row-Level Security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)

Geri alma sırası `commercial/db/rollback/0068_operational_integrity.sql` ve `0067_postgres_integrity.sql` şeklindedir. 0067, 5C olayına bağlı gerçek maliyetler varsa işlemi durdurur. Bu kayıtları koruyan bir düzeltme veya yükseltme öncesi yedek gerekir.

## Ayrı örnek işletme

Seed yalnız `agromax_seed_*` adlı PostgreSQL 17 veritabanını kabul eder ve mevcut işletme veya kullanıcı bulursa durur. Kayıtlar sentetiktir. İşletme adları DEMO ile başlar ve veritabanı `demo/seed:agromax-postgres17-v1` işaretini taşır. Üretim bağlantısına aktarılmaz. Fizik, kalibrasyon, sezon finansı, fiyat, filo, MRV ve emanet örnekleri mevcut motorlarla hesaplanır. Sensör ve uçuş verileri bir laboratuvar senaryosunu temsil eder.

```powershell
npm.cmd install --prefix data/postgres17-tools --no-audit --no-fund embedded-postgres@17.12.0-beta.19
node --import tsx scripts/check-postgres17.mjs
```

`scripts/build-postgres-seed.mjs` SQL dosyasını ve özel nesne klasörünü bir arada üretir. Aktif ilan ve yakın tarihli fiyat penceresi üretim günüyle bağlanır. Arşivlenmiş bağımsız ML örneklerini dahil etmek için `AGROMAX_SEED_VISION_ARCHIVE`, başarıyla çalışmış sentetik `check-vision-pilot.mjs` dizinini gösterir. `AGROMAX_VISION_ARCHIVE_POINTER` değişkeniyle bu test dizinini bir dosyaya yazdırabilirsin. İçeri alınan işçi çıktılarının dosya özetleri doğrulanır ve arşiv adayları yayına alınmaz.

Kendi izole veritabanında `AGROMAX_SEED_PASSWORD` ile yerel laboratuvar parolası belirleyip seed'i yeniden üret. SQL'i uygulamadan önce standart migration'ları çalıştır. Laboratuvar hesabı `laboratuvar@agromax-seed.invalid` adresini kullanır. Hazır SQL uygulandıktan sonra aynı iki ortam değişkeniyle `node --import tsx scripts/configure-postgres-seed-account.mjs` çalıştırarak hesabın parolasını belirleyebilirsin. `AGROMAX_DESKTOP_SEED_URL` yalnız `127.0.0.1` ve `agromax_seed_*` veritabanını kabul eder. `AGROMAX_DESKTOP_SEED_OBJECTS` üretilen nesne klasörünü gösterir. Normal EXE açılışı ayrı yerel profilini kullanır.

`commercial/db/seed/cleanup.sql` yalnız işaretli laboratuvar veritabanındaki kayıtları temizler. Temizlemeden önce tanınmayan hesap varsa durur. Migration şemasını korur. GeoTIFF, model ve uçuş dosyaları SQL dışında ayrı `objects` klasöründedir. Cihaza indirilen paket ve eşitlenmemiş taslaklar tarayıcı deposundadır. SQL seed sunucudaki eşitlenmiş örnekleri kurar.

Windows ve API kabulünü aynı yalıtılmış veritabanında denemek için `AGROMAX_SEED_EXE` değişkenini paket EXE'sine ayarlayıp kontrol komutunu çalıştır. Çıktılar arasında `verification.json` ve `windows` ekran görüntüleri bulunur.
