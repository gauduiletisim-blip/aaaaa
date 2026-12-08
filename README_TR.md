# GAU MARINE CLUB — SON IŞIK

GAU Marine Club etkinliği için katılımcı kayıt, 3D salon koltuk seçimi ve QR katılım kartı sistemi.

## Bu sürümde

- 12 sıra, her sırada solda 3 ve sağda 3 koltuk; toplam 72 koltuk.
- İki blok arasında geniş, boş bir orta koridor.
- Kullanıcının yüklediği film afişi hem karşılama ekranında hem de 3D salon perdesinde gösterilir.
- Perde görseli perspektifli üçgen dilimlerle çizilir; salon görünümünden seçilen koltuğa yumuşak kamera geçişi bulunur.
- Oturma açısı ön izlemesinde koltuk geometrileri kaldırılır; seçilen yerden perde engelsiz görünür.
- Üye başına bir koltuk/bilet; misafirler bir rezervasyonda en fazla altı koltuk seçebilir.
- Üye bileti, sunucunun oluşturduğu HttpOnly cihaz çereziyle aynı tarayıcı cihazına bağlanır.
- Rezervasyonlar sunucu tarafında kontrol edilir; aynı koltuğun birden fazla kez alınması engellenir.
- Dijital kart, kart numarası ve QR koduyla tekrar açılabilir.
- Yönetim panelinden etkinlik afişi değiştirilebilir.

## Kurulum

Node.js 18 veya üzeri gerekir. Proje harici npm paketi kullanmaz.

### Windows

1. ZIP dosyasını çıkar.
2. `start-windows.bat` dosyasına çift tıkla.
3. Tarayıcıda `http://localhost:3000` adresini aç.

### macOS

1. ZIP dosyasını çıkar.
2. Terminal'de proje klasörüne gir.
3. `chmod +x start-macos.command` komutunu bir kez çalıştır.
4. `./start-macos.command` komutunu çalıştır.
5. Tarayıcıda `http://localhost:3000` adresini aç.

## Yönetim paneli

- Adres: `http://localhost:3000/admin`
- İlk parola: `GAUMarine-Change-Me-2026!`

Yayına almadan önce `.env.example` dosyasını `.env` olarak kopyala ve `ADMIN_PASSWORD` değerini güçlü, benzersiz bir parolayla değiştir. Barındırma ortamı HTTPS kullanıyorsa `COOKIE_SECURE=true` ayarla. Kalıcı disk olmadan yayımlama yapma; `data/store.json` rezervasyonları ve katılımcı kayıtlarını tutar.

## Üye başına tek bilet sınırı

Kulüp üyesi profili bir cihaz/tarayıcı çereziyle ilişkilendirilir. Aynı çerezle ikinci bir üye profili veya ikinci bir üye bileti oluşturulamaz; rezervasyon API'si üye için yalnızca bir koltuğu kabul eder. Bu kontrol normal kullanımda aynı tarayıcıda ikinci bilet alımını önler. Kullanıcı tarayıcı verilerini/çerezleri temizler veya farklı tarayıcı profili ya da gizli pencere kullanırsa yeni bir cihaz kimliği oluşabilir. Gerçek anlamda öğrenci başına tek bilet garantisi için sonraki aşamada GAÜ öğrenci hesabı veya öğrenci numarası doğrulaması gerekir.

## Kayıt ve veri

- `data/store.json`: katılımcı profilleri, rezervasyonlar ve ayarlar.
- `public/uploads/`: yönetim panelinden yüklenen etkinlik afişi.
- `public/assets/son-isik-poster.webp`: bu sürümde gönderdiğin gösterim afişi.
- `public/assets/gau-marine-club-logo.webp`: gönderdiğin kulüp logosu.

Canlıya almadan önce KVKK aydınlatma metnindeki veri sorumlusu, hukuki dayanak, saklama süresi ve resmi başvuru bilgilerini GAÜ/etkinlik organizatörüyle doğrula.
