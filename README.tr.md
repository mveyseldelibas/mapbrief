# mapbrief

**Bir coğrafi veri dosyasını, WhatsApp ya da e-postayla gönderebileceğiniz tek bir `.html` haritaya çevirir.**
Karşı taraf herhangi bir tarayıcıda açar: uygulama yok, hesap yok, internetsiz de çalışır. Veriniz hiçbir sunucuya gitmez.

[English](README.md) · [Web uygulaması](https://mveyseldelibas.github.io/mapbrief/) · MIT

![Demo: KML dosyası tek .html haritaya dönüşüyor, WhatsApp ile gönderiliyor, diğer telefonda internetsiz açılıyor](docs/images/demo.gif)

## Neden

Bir CBS uzmanının elinde bir katman var. Onu görmesi gereken kişi (yönetici, muhtar, müşteri, gazeteci) CBS kullanmıyor ve hesap açmak ya da bir şey kurmak zorunda kalmamalı. ArcGIS Online, Felt gibi barındırılan araçlar hesap ister ve verinin bulutta bir kopyasını tutar. Web haritası dışa aktaran QGIS eklentileri gönderen tarafta QGIS, alıcı tarafta çoğu zaman bir web sunucusu gerektirir. mapbrief bilerek dardır: **dosyayı tarayıcıda bırak, tek bir `.html` al, gönder.**

- **Tek dosya.** Leaflet, stiller, veriniz ve küçük bir çevrimdışı dünya haritası içinde. CDN yok, karo gerekmiyor, sunucu yok.
- **Çevrimdışı.** Telefonda çekim olmasa da `file://` ile açılır. Arama, açılır pencere, lejand ve tam ekran çalışır.
- **Gizli.** Dosya tarayıcı sekmenizde okunur, hiçbir şey yüklenmez. Çıktı, alıcı isteğe bağlı OpenStreetMap altlığını açmadıkça ağ isteği yapmaz.
- **Ne çıkacağına siz karar verirsiniz.** Dosyaya yalnız işaretlediğiniz sütunlar yazılır.
- **Önce telefon.** Dokunmaya uygun düğmeler, ekrana sığan pencereler, kapalı başlayan lejand, Türkçe harflere duyarlı arama.

## Kullanım

**Web uygulaması:** build'den (`npm run build`, sonra `dist/` klasörünü sunun) ya da GitHub Pages sitesinden açın. Dosyayı bırakın, ayarlayın, **.html indir**'e basın.

**Telefonda uygulama olarak:** web uygulaması bir PWA'dır. GitHub Pages sitesini açıp üstteki **Ana ekrana ekle**'ye dokunun (Android Chrome, Edge, Samsung Internet; yüklendikten sonra düğme soluk görünür). iPhone ve iPad'de aynı düğme Safari'nin Paylaş düğmesini gösterir → **Ana Ekrana Ekle** (Apple hiçbir sayfanın kendini yüklemesine izin vermez). İlk açılıştan sonra internetsiz de açılır ve çalışır.

- **Android:** ana ekrana eklendikten sonra mapbrief paylaş menüsünde görünür. WhatsApp, Gmail ya da Dosyalar'da bir `.kml`, `.geojson`, `.gpx`, `.zip`... dosyasını **mapbrief** ile paylaşın, doğrudan açılır. Harita hazır olunca **Paylaş…** düğmesi `.html` dosyasını kaydetmeden WhatsApp'a ya da e-postaya gönderir.
- **iPhone:** iOS, web uygulamalarının paylaş menüsünden dosya almasına izin vermiyor. Dosyayı önce Dosyalar uygulamasına kaydedip mapbrief'te seçin. Hazır haritayı göndermek için **Paylaş…** çalışır.
- Paylaşılan dosyalar yalnız telefondaki tarayıcının yerel depolamasından geçer ve okunur okunmaz silinir.

**Komut satırı** (Node 18+):

```bash
npx mapbrief yerler.geojson -o harita.html --title "Yerler" --label ad --popup ad,tur
npx mapbrief arazi.zip --crs EPSG:5254 --simplify 5 --decimals 5     # projeksiyonlu zipli shapefile
npx mapbrief veri.csv --list-columns                                  # önce sütunlara ve kişisel veri ipuçlarına bakın
```

(`npx mapbrief` paket yayımlandıktan sonra çalışır; o zamana kadar `node bin/mapbrief.js`.) Tüm seçenekler için `mapbrief --help`.

Girdi: GeoJSON, zipli Shapefile (ya da ayrı `.shp` `.dbf` `.prj`), KML, KMZ, GPX, CSV/TSV (lat/lon, `enlem`/`boylam` ya da WKT sütunu), GeoPackage (katman seçilir), FlatGeobuf.

## Kişisel veri: göndermeden önce okuyun

Alıcı, dahil ettiğiniz **her şeyi** okuyabilir; açılır pencerede görünmeyen sütunlar da dahil, çünkü veri dosyanın içinde metin olarak durur. İşaretlemediğiniz sütunlar dosyada hiç yoktur. mapbrief varsayılan olarak bir etiket sütunu ve en çok altı sıradan sütun seçer; kişisel veriye benzeyen sütunları (kişi adı, telefon, e-posta, doğru sağlama toplamlı T.C. kimlik numarası, IBAN, adres, IP) dışarıda bırakır. Bu denetim bir sezgisel yöntemdir, her şeyi göremez. Sütun listesine kendiniz de bakın. Uyarı üretici sayfada tekrarlanır, komut satırı her çalışmadan sonra yazdırır.

## Boyut

Üretici, ayarları değiştirdikçe dosya boyutunu tam olarak gösterir. Birkaç yüz nesneli bir harita yaklaşık 250 KB'tır (bunun 232 KB'ı görüntüleyici ve dünya haritası). Koordinat basamağını azaltabilir (5 basamak yaklaşık 1 m, varsayılan), çizgi ve alanları sadeleştirebilir (Douglas-Peucker, tolerans metre), sütun çıkarabilir ve gömülü veriyi gzip ile sıkıştırabilirsiniz (veri 50 KB üstündeyse otomatik). 5 MB (eski telefonlarda yavaş), 15 MB ve 25 MB (tipik e-posta sınırları) için ve 20.000 nesneden itibaren (telefonlar yavaşlar) uyarı çıkar.

## İsteğe bağlı OpenStreetMap altlığı

Varsayılan olarak kapalıdır, kendiliğinden yüklenmez. Seçeneği açık bırakırsanız alıcı altlık menüsünden **OpenStreetMap (internet gerekir)** seçebilir. Ancak o zaman tarayıcı `tile.openstreetmap.org` adresinden karo ister; yani **alıcının IP adresi ve baktığı alan OpenStreetMap'e gönderilir**. [Karo kullanım politikasının](https://operations.osmfoundation.org/policies/tiles/) istediği gibi "© OpenStreetMap contributors" atfı telif sayfası bağlantısıyla gösterilir. Politika hafif kullanım içindir. Diskten açılan dosya `Referer` göndermez, OSM isteklerin nereden geldiğini ayırt edemez; haritayı çok sayıda kişiye dağıtacaksanız kendi karo servisinizi kullanın. Seçeneği tamamen kapatabilirsiniz (`--no-osm`); o zaman dosyanın Content-Security-Policy satırında da OSM adresi bulunmaz.

## Çıktı dosyası ne kadar güvenli?

- Veri değerleri sayfaya metin olarak (`textContent`) eklenir, asla HTML olarak değil. Gömülü JSON `<`, `>`, `&` ve satır ayırıcı içeremez.
- Dosya bir `Content-Security-Policy` taşır: yalnız görüntüleyici betiği (SHA-256 özetiyle) çalışabilir, `connect-src 'none'`, çerçeve ve form yok. Kaçışlamada bir hata olsa bile enjekte edilen betik çalışamaz.
- Testler: kötü niyetli değerler (`<script>`, `</script>`, `"><img onerror>`, `javascript:` bağlantıları; değerlerde, sütun adlarında, başlıkta, açıklamada) düz metin olarak gösterilir ve hiçbir şey çalışmaz (tarayıcı testi; gerçek bir sorun bulundu ve düzeltildi: Leaflet metin tipindeki ipuçlarını HTML sayar). Statik bir denetim çıktıdaki tüm adresleri listeler; yalnız isteğe bağlı bağlantılara ve karo sunucusuna izin verilir. Bir tarayıcı testi dosyayı ağ kapalıyken `file://` ile açar ve sıfır dış istek olduğunu doğrular.

## Ne değildir

- Web CBS değildir: harita başına tek veri seti, düzenleme yok, zaman çubuğu yok, sunucu tarafı yok.
- Sır saklamak için değildir. Dosyaya sahip olan veriye sahiptir.
- Çizim Leaflet canvas ile yapılır. On binlerce şekil çalışır, yüz binlercesi telefonlarda çalışmaz.

## Bilinen sınırlar

- **Çevrimdışı altlık kabadır.** Natural Earth 1:110m ülke sınırlarıdır (yaklaşık 1 km'ye yuvarlanmış); yakınlaştırınca düz zeminde yalnız kendi verinizi görürsünüz. Sokaklar için OSM'yi açın (internet gerekir).
- **Konum** yalnız tarayıcının sunduğu yerde denenir, olmazsa kullanıcıya açıklama gösterilir. Doğrulanan: Windows'ta Edge (Chromium), `file://` ile, izin verilmiş ve reddedilmiş durumlar. Gerçek telefonlarda ya da sohbet uygulamalarının yerleşik görüntüleyicilerinde doğrulanmadı; onlar engelleyebilir.
- **Denenen tarayıcılar:** Windows'ta Edge (Chromium), dokunmalı telefon emülasyonu dahil. Gerçek iOS/Safari ve Firefox'ta denenmedi. iPhone Safari'de öğe tam ekran API'si yoktur, bu yüzden düğme özellik denetimiyle gizlenir.
- **Sohbet uygulamaları:** bazı uygulamalar HTML eklerini betikleri kapalı yerleşik bir görüntüleyicide açar. Belge olarak gönderin; harita görünmezse tarayıcıda açmalarını söyleyin.
- **Koordinat sistemi:** küçük bir yerleşik küme (WGS 84, Web Mercator, UTM bölgeleri, ETRS89 UTM, TUREF/TM bölgeleri, LAEA Avrupa, Lambert-93, İngiliz Ulusal Izgarası) ile PROJ dizesi olarak verilen ya da `.prj` içinde WKT bulunan sistemler. EPSG veritabanı ve datum kayma ızgaraları yok; farklı datumlu coğrafi sistemler not düşülerek olduğu gibi kullanılır.
- Henüz yok: TopoJSON, DXF, GeoParquet, bir haritada birden çok katman, KML stil/simgeleri (renk mapbrief'te seçilir), 3B/zaman.
- Okuyucuların yükleme sonrası notları yalnız İngilizcedir.

## Benzer araçlar

mapbrief harita paylaşmanın birkaç yolundan biridir; aşağıdakiler sizin işinize daha uygun olabilir.

- **ArcGIS Online, Felt, Mapbox Studio, Google My Maps:** barındırılan, ortak çalışmalı, daha zengin haritalar; hesap ister ve veriyi kendi bulutunda tutar.
- **qgis2web** ve **Instant WebGIS Viewer** (QGIS eklentileri): QGIS projesinden çok daha fazla stil denetimiyle web haritası verir; QGIS gerekir, çıktı çoğunlukla barındırılacak bir klasördür.
- **kepler.gl**, **geojson.io**, **uMap**, **folium / Leaflet tabanlı Python araçları:** keşif, düzenleme ya da not defteri iş akışları; dışa aktarımlar sıklıkla bir CDN'ye ya da barındırılan servise bağlıdır.
- **Mapshaper** ve **QGIS** veriyi dönüştürür ve sadeleştirir; mapbrief onların yerini almaya çalışmaz.

mapbrief'in dar iddiası: hiçbir şey kurmadan üretilen, tek ve çevrimdışı bir dosya ve "bilgisayarımdan ne çıkıyor" diye soran açık bir adım.

## Geliştirme

```bash
npm install
npm test            # 61 birim/CLI testi
npm run build       # görüntüleyici şablonu, sonra web uygulaması dist/ içine
npm run e2e         # sistemdeki Edge/Chrome ile tarayıcı testleri (62 denetim)
```

Bkz. [CONTRIBUTING.md](CONTRIBUTING.md). Yapı: `src/core` (okuyucular, geometri, üretim), `src/viewer` (harita sayfası), `src/app` (web uygulaması), `bin` (CLI), `scripts` (derleme, örnekler, tarayıcı testleri), `examples` (açık veri ve üretilmiş haritalar).

## Atıf ve lisanslar

MIT, bkz. [LICENSE](LICENSE). Üçüncü taraf bileşenler: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). Dünya sınırları: Natural Earth (kamu malı). `examples/` içindeki örnek veri Natural Earth'ten türetilmiştir. Alıcı açarsa harita karoları: © OpenStreetMap contributors (ODbL). Bazı test yardımcıları DropGeo'dan (MIT, aynı yazar) alınmıştır.
