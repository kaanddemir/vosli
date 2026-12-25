# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli tilki simgesi" width="160" />

**Kelime öğrenme uygulaması.**

[English](README.md) · Türkçe
</div>

## Vosli Nedir?

Vosli bir kelime öğrenme uygulamasıdır. Kelimeleri kendi anlamlarınla ekler ya da bir dosyadan içe aktarırsın, sonra pratik ve aralıklı tekrarla çalışırsın. Tarayıcıda çalışır; sunucu, hesap veya ücretli servis gerektirmez.

Ayarlar’da birbirinden bağımsız iki seçim vardır:

- **Öğrenilen dil:** Almanca, İngilizce veya Diğer. Her biri kendi kelimeleri, koleksiyonları ve ilerlemesiyle ayrı bir çalışma alanıdır. Diğer, her dilden kelime alır; sözlük denetimi, telaffuz ve başlangıç seti içermez.
- **Arayüz dili:** İngilizce (varsayılan), Türkçe veya Almanca. Yalnızca uygulamanın metinlerini değiştirir; kelimelere ve ilerlemeye dokunmaz.

## Neler Yapabilir?

- Kelime ekler, düzenler, arar, favorilere alır ve koleksiyonlarda düzenler.
- Yapıştırılan metin, CSV ve metin katmanlı PDF dosyalarını önizlemeyle içe aktarır.
- Serbest Pratik sunar: yazarak, dinleyerek, kartlarla veya kendi kelimelerinden oluşan çoktan seçmeli testle. Tekrar takvimini hiç değiştirmez.
- Akıllı Tekrar'da FSRS-6 ile tekrar planlar. Yeni kelimeler sorulmadan önce gösterilir, küçük bir yazım hatası bir kez düzeltilebilir.
- Yeni kelimeler için günlük hedef belirler (5, 10 veya 20). Hedef hiçbir zaman sınır değildir. Tekrar planındaki aylık takvim, her günün hedefinin ne kadarına ulaşıldığını gösterir.
- Almanca ve İngilizcede yazımı çevrimdışı sözlükle denetler; denetim yalnızca öneride bulunur. Almancada artikelleri de denetler ve çalıştırır (der, die, das); İngilizcede Amerikan ve İngiliz yazımlarını aynı cevap olarak kabul eder.
- Telaffuzu gerçek insan kayıtlarıyla dinletir: Almanca ile Amerikan veya İngiliz İngilizcesi.
- Bütün çalışma alanlarını tek bir JSON dosyasına yedekler (eski, yalnızca Almanca yedekler de geri yüklenir) ve kurulabilir bir PWA olarak çevrimdışı çalışır.

## Nasıl Çalışır?

1. Kelimeleri elle girer veya bir dosyadan içe aktarırsın.
2. İçe aktarılan satırlar kaydedilmeden önce gözden geçirilir; Almancada sözlük yalnızca uyarır ve öneri sunar.
3. Kelimeler Serbest Pratik veya Akıllı Tekrar ile çalışılır.
4. Akıllı Tekrar her kelimenin kelime-anlam ve anlam-kelime becerilerini ayrı planlar. Almancada artikel yanlış yanıtlanınca ayrı bir beceri olarak eklenir.
5. Veriler cihazda, IndexedDB'de kalır.

## Kullanılan Teknolojiler

- **Ön yüz:** Preact, TypeScript, Vite
- **Veri:** IndexedDB, Dexie
- **Tekrar planlama:** ts-fsrs (FSRS-6)
- **PDF okuma:** PDF.js
- **Çevrimdışı:** vite-plugin-pwa
- **Testler:** Vitest, Playwright, axe

## Kurulum

Gereksinimler:

- Node.js 24 (`.nvmrc`)

Bağımlılıkları kurun ve uygulamayı başlatın:

```bash
npm ci
npm run dev
```

Temel kontroller:

```bash
npm run typecheck && npm test && npm run build
```

Tarayıcı testleri için önce `npx playwright install`, ardından `npm run test:e2e` çalıştırın. Üretim çıktısı `dist` klasörüne yazılır ve herhangi bir statik sunucuda çalışır.

## Proje Yapısı

```text
vosli/
├── src/
│   ├── core/            # depolamadan bağımsız mantık ve FSRS
│   ├── data/            # veritabanı, işlemler ve yedekleme
│   ├── audio/           # telaffuz kayıtları ve oynatma
│   ├── ui/              # ekranlar ve bileşenler
│   └── styles/          # tasarım değişkenleri ve stiller
├── public/
│   ├── dictionary/      # dile göre çevrimdışı sözlükler (de/, en/)
│   └── pronunciation/   # dile göre telaffuz listeleri ve künyeler (de/, en/)
├── scripts/             # sözlük ve telaffuz verisi araçları
├── tests/               # birim testleri
└── e2e/                 # tarayıcı testleri
```

## Veri Kaynakları

- **Almanca sözlük ve telaffuz listesi:** [Kaikki.org](https://kaikki.org/dewiktionary/rawdata.html) üzerinden Almanca Vikisözlük'ün 1 Kasım 2026 tarihli dökümünden üretilir.
- **İngilizce sözlük:** [English Speller Database](https://github.com/en-wl/wordlist) (ESDB, eski adıyla SCOWL) verisinin 3 Aralık 2026 sürümünden üretilir.
- **A1, A2 ve B1 Essentials:** Almanca ve İngilizce için kelime seçimi ve anlamlar Vosli'ye aittir. Düzeyler yol göstericidir, resmî bir CEFR listesi değildir. Başvurulan kaynaklar:
  - Düzeyler: *The CEFR-J Wordlist Version 1.6. Compiled by Yukio Tono, Tokyo University of Foreign Studies. Retrieved from https://www.cefr-j.org/download.html on 24/12/2026.*
  - Almanca başlangıç kelimeleri: [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) (CC BY 4.0), Kawaguchi 2007; Bond, Nomoto, Morgado da Costa & Bond 2020.
  - Eksikler ve kelime sıklığı: orgtre'nin [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) listesi (CC BY 3.0); verisi uygulamada yer almaz.
- **İngilizce telaffuz listesi:** [Kaikki.org](https://kaikki.org/dictionary/English/) üzerinden İngilizce Vikisözlük'ün (30 Ekim 2026) ve Almanca Vikisözlük'ün (1 Kasım 2026) İngilizce maddelerinden üretilir. İkisinde de kaydı olmayan kelimeler için, [Lingua Libre](https://lingualibre.org/) kayıtları dahil, Wikimedia Commons'ın kendi kategorilerine bakılır.
- **Kayıtlar:** [Wikimedia Commons](https://commons.wikimedia.org/) dosyalarıdır. Her birinin lisansı ve yazarı orada kontrol edilmiştir. İngilizce kayıtlar yalnızca Amerikan veya İngiliz İngilizcesiyse kullanılır; *lead* gibi iki türlü okunan kelimelere yeni kayıt eklenmez.
- **Gizlilik:** kayıtlar uygulamayla gelmez ve saklanmaz. Her biri hoparlöre dokunduğunda Commons'tan yüklenir; bu yüzden telaffuz internet gerektirir ve Wikimedia dinlenen kelimeyi görebilir.

Güncelleme adımları [scripts/build-dictionary.mjs](scripts/build-dictionary.mjs), [scripts/build-english-dictionary.mjs](scripts/build-english-dictionary.mjs), [scripts/sync-commons-audio.mjs](scripts/sync-commons-audio.mjs) (İngilizce için `--language en --wiktionary <file>`) ve [scripts/build-english-audio.mjs](scripts/build-english-audio.mjs) dosyalarının başında anlatılır.

## Lisans

Vosli'nin kendi kodu [MIT Lisansı](LICENSE) altındadır. Birlikte gelen yazı tipi ve kütüphaneler kendi lisanslarını korur; her derleme bunları `third-party-licenses.txt` dosyasında listeler, uygulama da **Ayarlar → Kaynaklar ve Lisanslar** sayfasında gösterir.

Almanca sözlük ve telaffuz listesi verileri [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) lisanslıdır; ayrıntılar [public/dictionary/de/LICENSE.txt](public/dictionary/de/LICENSE.txt), [public/pronunciation/de/LICENSE.txt](public/pronunciation/de/LICENSE.txt) ve [public/pronunciation/en/LICENSE.txt](public/pronunciation/en/LICENSE.txt) dosyalarındadır. İngilizce sözlük verisi, her kopyada kalması gereken [public/dictionary/en/LICENSE.txt](public/dictionary/en/LICENSE.txt) bildirimlerini taşır. Telaffuz kayıtlarının lisansı kayda göre değişir ve her kelimenin sayfasında gösterilir.

<div align="center">
  <p><a href="https://heykaan.dev">heykaan.dev</a> tarafından geliştirildi.</p>
</div>
