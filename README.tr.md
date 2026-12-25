# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli tilki simgesi" width="160" />

**Senin kelimelerin. Senin yolun.**<br />
Kişisel kelime uygulaması.

[English](README.md) · Türkçe
</div>

## Vosli Nedir?

Vosli kişisel bir kelime uygulamasıdır. Öğrenmek istediğin kelimeleri ekler, düzenler ve kendi yönteminle çalışırsın.

Her dilden kelime ekleyebilir, anlamlarını kendin yazabilirsin. Almanca ve İngilizce için şu anda özel araçlar da var. Vosli tarayıcıda çalışır ve hesap gerektirmez.

## Neler Yapabilir?

- **Kelime toplama:** Kelimeleri elle ekle ya da yapıştırılan metinden, CSV'den veya metin içeren PDF'ten içe aktar; satırları kaydetmeden önce kontrol et. Favorilere ve koleksiyonlara ayır.
- **Serbest pratik:** Yazarak, kartlarla, dinleyerek veya kendi kelimelerinden oluşan çoktan seçmeli testle çalış. Tekrar takvimini hiç değiştirmez.
- **Akıllı tekrar:** Kelimeleri doğru zamanda yeniden sorar, yenileri sormadan önce gösterir. Günlük hedef bir sınır değildir.
- **Yedekleme:** Her şeyi tek dosyaya kaydet, başka bir cihazda geri yükle.
- **Çevrimdışı kullanım:** Uygulama olarak yükle; telaffuz dışında her şey bağlantı olmadan çalışır.

| Özel araçlar | Almanca | İngilizce | Diğer |
| --- | --- | --- | --- |
| Giriş uyarıları | Artikel, yazım, büyük harf, çekimli biçim | Olası yazım hataları, küçük harfle yazılan özel adlar | – |
| Ses kayıtları ve dinleme pratiği | Var | Amerikan veya İngiliz | – |
| A1, A2 ve B1 Essentials | Var | Var | – |
| Artikel çalışması (der, die, das) | Var | – | – |

Koleksiyonlar ve iki çalışma biçimi üçünde de vardır. *Diğer*, geri kalan bütün diller için tek bir ortak alandır. Uygulamanın kendi metinleri ayrı bir seçimdir: İngilizce, Türkçe veya Almanca.

## Nasıl Çalışır?

1. Öğrendiğin dili seç. Her birinin kelimeleri, koleksiyonları ve ilerlemesi ayrıdır; Ayarlar'dan geçiş yapabilirsin.
2. Kelime ekle veya içe aktar. Uyarılar yalnızca öneridir; Vosli hiçbir kelimeyi kendiliğinden değiştirmez.
3. Serbest pratik veya Akıllı tekrar ile çalış. Akıllı tekrar, kelimeden anlama ve anlamdan kelimeye yönlerini ayrı planlar. Almancada artikelini yanlış yazdığın kelimeye ayrıca artikel soruları eklenir.
4. Ara sıra yedek al. Kelimeler bu tarayıcıda saklanır; deposu temizlenirse silinir.

## Kullanılan Teknolojiler

- **Uygulama:** Preact, TypeScript, Vite, vite-plugin-pwa
- **Veri:** Dexie ile IndexedDB
- **Tekrar planlama:** ts-fsrs ile FSRS-6
- **PDF okuma:** PDF.js
- **Testler:** Vitest, Playwright, axe

## Kurulum

Node.js 24 gerekir.

```bash
npm ci
npm run dev
```

Değişiklikleri `npm run typecheck`, `npm test` ve `npm run build` ile kontrol et. Tarayıcı testleri için bir kez `npx playwright install`, ardından `npm run test:e2e` çalıştır. `dist` klasöründeki derleme her statik sunucuda çalışır. Katkı kuralları [AGENTS.md](AGENTS.md) dosyasındadır (İngilizce).

## Proje Yapısı

```text
vosli/
├── src/
│   ├── core/            # depolama ve arayüzden bağımsız mantık, tekrar planlama dahil
│   ├── data/            # veritabanı, yedekler ve başlangıç setleri
│   ├── audio/           # telaffuz oynatma
│   ├── i18n/            # arayüz metinleri
│   ├── ui/              # ekranlar ve bileşenler
│   └── styles/          # tasarım değişkenleri ve stiller
├── public/              # simgeler, sözlükler ve telaffuz listeleri
├── scripts/             # dil verilerini üreten araçlar
├── tests/               # birim testleri
└── e2e/                 # tarayıcı testleri
```

## Veri Kaynakları

- **Almanca sözlük ve telaffuz listesi:** Almanca Vikisözlük, 1 Kasım 2026 dökümü, [Kaikki.org](https://kaikki.org/dewiktionary/rawdata.html) üzerinden.
- **İngilizce sözlük:** [English Speller Database](https://github.com/en-wl/wordlist) (ESDB, eski adıyla SCOWL), 3 Aralık 2026 sürümü.
- **İngilizce telaffuz listesi:** İngilizce Vikisözlük (30 Ekim 2026, [Kaikki.org](https://kaikki.org/dictionary/English/) üzerinden), Almanca Vikisözlük (1 Kasım 2026) ve [Lingua Libre](https://lingualibre.org/) kayıtları dahil Wikimedia Commons'ın kendi kategorileri.
- **Ses kayıtları:** [Wikimedia Commons](https://commons.wikimedia.org/)'taki insan sesleri; yaklaşık 86.500 Almanca ve 55.200 İngilizce sözlük maddesinin kaydı var. Uygulamayla gelmez ve saklanmazlar: her biri çalındığında Commons'tan yüklenir, bu yüzden Wikimedia isteği görebilir.
- **Essentials:** Kelime seçimi ve anlamlar Vosli'ye aittir. Düzeyler yol göstericidir, resmî bir CEFR listesi değildir. Başvurulan kaynaklar:
  - Düzeyler: *The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.*
  - Almanca başlangıç kelimeleri: [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) (CC BY 4.0), Kawaguchi 2007; Bond, Nomoto, Morgado da Costa & Bond 2020.
  - Eksikler ve kelime sıklığı: orgtre'nin [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) listesi (CC BY 3.0); verisi uygulamada yer almaz.

Verileri güncellemek için [scripts/](scripts/) klasöründeki derleme betiklerinin başındaki adımları izle.

## Lisans

Vosli'nin kendi kodu [MIT Lisansı](LICENSE) altındadır. Birlikte gelen kütüphaneler ve yazı tipi kendi lisanslarını korur; bunlar her derlemenin `third-party-licenses.txt` dosyasında ve uygulamada **Ayarlar → Kaynaklar ve Lisanslar** sayfasında listelenir.

Dil verilerinin koşulları ayrıdır ve her kopyayla birlikte kalmalıdır:

- **Almanca sözlük ve iki telaffuz listesi:** [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Bildirimler: [Almanca sözlük](public/dictionary/de/LICENSE.txt), [Almanca telaffuz](public/pronunciation/de/LICENSE.txt), [İngilizce telaffuz](public/pronunciation/en/LICENSE.txt).
- **İngilizce sözlük:** [ESDB bildirimleri](public/dictionary/en/LICENSE.txt).
- **Ses kayıtları:** Her birinin yazarı ve lisansı ayrıdır, kelimenin sayfasında gösterilir.

<div align="center">
  <p><a href="https://heykaan.dev">heykaan.dev</a> tarafından geliştirildi.</p>
</div>
