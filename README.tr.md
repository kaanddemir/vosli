# Vosli

<div align="center">
  <img src="public/icons/icon-512.png" alt="Vosli tilki simgesi" width="160" />

**Senin kelimelerin. Senin yolun.**<br />
Kişisel kelime uygulaması.

[vosli.app](https://vosli.app/tr/)

[English](README.md) · Türkçe · [Deutsch](README.de.md)
</div>

## Vosli Nedir?

Vosli, her dil için kişisel bir kelime uygulamasıdır. Öğrenmek istediğin kelimeleri kendi yazdığın anlamlarla ekler, düzenler ve kendi yönteminle çalışırsın.

Tarayıcıda çalışır ve hesap gerektirmez. Aynı kelimeleri birden fazla cihazda kullanmak istersen giriş yapman yeterli. Almanca ve İngilizce için özel araçlar da var.

## Neler Yapabilir?

Bunlar her dilde çalışır:

- **Kelime toplama:** Kelimeleri elle ekle ya da yapıştırılan metinden, CSV'den veya metin içeren PDF'ten içe aktar; satırları kaydetmeden önce kontrol et. Favorilere ve koleksiyonlara ayır.
- **Serbest pratik:** Yazarak, kartlarla veya kendi kelimelerinden oluşan çoktan seçmeli testle çalış. Tekrar takvimini hiç değiştirmez.
- **Akıllı tekrar:** Kelimeleri doğru zamanda yeniden sorar, yenileri sormadan önce gösterir. Günlük hedef bir sınır değildir.
- **Yedekleme:** Her şeyi tek dosyaya kaydet, başka bir cihazda geri yükle.
- **Birden fazla cihaz:** İstersen Google ile giriş yap; kelimelerin ve ilerlemen seninle gelir. Hesabın yoksa kelimelerin cihazından çıkmaz.
- **Çevrimdışı kullanım:** Uygulama olarak yükle; telaffuz dışında her şey bağlantı olmadan çalışır.

Bunlar dile göre değişir:

| Özel araçlar | Almanca | İngilizce | Diğer |
| --- | --- | --- | --- |
| Giriş uyarıları | Artikel, yazım, büyük harf, çekimli biçim | Olası yazım hataları, küçük harfle yazılan özel adlar | – |
| Ses kayıtları ve dinleme pratiği | Var | Var | – |
| A1, A2 ve B1 Essentials | Var | Var | – |
| Artikel çalışması (der, die, das) | Var | – | – |

*Diğer*, geri kalan bütün diller için tek bir ortak alandır. Uygulamanın kendi metinleri ayrı bir seçimdir: İngilizce, Türkçe veya Almanca.

## Nasıl Çalışır?

1. Öğrendiğin dili seç. Her birinin kelimeleri, koleksiyonları ve ilerlemesi ayrıdır; Ayarlar'dan geçiş yapabilirsin.
2. Kelime ekle veya içe aktar. Uyarılar yalnızca öneridir; Vosli hiçbir kelimeyi kendiliğinden değiştirmez.
3. Serbest pratik veya Akıllı tekrar ile çalış. Akıllı tekrar, kelimeden anlama ve anlamdan kelimeye yönlerini ayrı planlar.
4. Ara sıra yedek al. Hesabın yoksa kelimeler yalnızca bu tarayıcıda, bu web adresi için saklanır: deposu temizlenirse silinirler, başka bir yere yalnızca yedekle taşınırlar. Hesabın varsa internette de saklanır ve cihazlarında ortak olurlar.

Nelerin saklandığı ve cihazından nelerin çıktığı [gizlilik metninde](PRIVACY.md) anlatılır (İngilizce; Türkçesi [sitede](https://vosli.app/tr/privacy/)).

## Kullanılan Teknolojiler

- **Uygulama:** Preact, TypeScript, Vite, vite-plugin-pwa
- **Web sitesi:** Astro, yalnızca statik sayfalar
- **Veri:** Dexie ile IndexedDB
- **Hesaplar:** PostgreSQL ile Supabase, Google ile giriş
- **Tekrar planlama:** ts-fsrs ile FSRS-6
- **PDF okuma:** PDF.js
- **Testler:** Vitest, Playwright, axe

## Kurulum

Node.js 24 gerekir.

```bash
npm ci
npm ci --prefix site
npm run dev        # uygulama
npm run dev:site   # web sitesi
```

- **Kontrol:** `npm run typecheck`, `npm test` ve `npm run build`. Tarayıcı testleri için bir kez `npx playwright install`, ardından `npm run test:e2e` çalıştır. `npm run test:backend` hesapları ve eşitlemeyi yerel bir veritabanında sınar; `brew install postgresql@17 postgrest` gerektirir.
- **Derleme:** `npm run build` siteyi `dist` klasörünün köküne, uygulamayı `/app/` altına koyar. `npm run preview` ikisini birlikte gösterir.
- **Katkı:** Geliştirme kuralları [AGENTS.md](AGENTS.md) dosyasındadır (İngilizce).

## Proje Yapısı

```text
vosli/
├── src/
│   ├── core/            # depolama ve arayüzden bağımsız mantık, tekrar planlama dahil
│   │   └── languages/   # Almanca, İngilizce ve Diğer'in kendine özgü kuralları
│   ├── data/            # veritabanı, yedekler, başlangıç setleri ve eşitleme
│   ├── account/         # giriş ve eşitlemenin zamanı
│   ├── dictionary/      # kelime denetimlerini yükleme
│   ├── pdf/             # PDF kelime listelerini okuma
│   ├── audio/           # telaffuz oynatma
│   ├── i18n/            # arayüz metinleri
│   ├── ui/              # ekranlar ve bileşenler
│   └── styles/          # tasarım değişkenleri ve stiller
├── site/                # web sitesi, kendi paketleriyle
├── supabase/            # buluttaki veritabanı ve fonksiyonlar
├── docs/                # hesapların ve eşitlemenin nasıl çalıştığı
├── public/              # simgeler, sözlükler ve telaffuz listeleri
├── design/              # paylaşım görsellerinin kaynakları
├── scripts/             # dil verisi, derleme ve bakım araçları
├── tests/               # birim ve arka uç testleri
└── e2e/                 # tarayıcı testleri
```

## Veri Kaynakları

**Sözlükler**

- [Almanca Vikisözlük](https://de.wiktionary.org/) · CC BY-SA 4.0 · Almanca kelimeleri ve artikelleri kontrol eder.
- [English Speller Database (ESDB)](https://github.com/en-wl/wordlist) · İngilizce yazımı kontrol eder.

**Essentials**

- [CEFR-J Wordlist Version 1.6](https://www.cefr-j.org/download.html) · Yukio Tono, Tokyo University of Foreign Studies · Kelime düzeyleri için yol gösterici. Kelime seçimi ve anlamlar Vosli'ye aittir, resmî bir CEFR listesi değildir.
- [TUFS Basic Vocabulary](https://malindo.aa-ken.jp/TUFSOpenLgResources.html) · CC BY 4.0 · Almanca başlangıç kelimeleri için başvuru kaynağı.
- [google-books-ngram-frequency](https://github.com/orgtre/google-books-ngram-frequency) · CC BY 3.0 · Kelimelerin yaygınlığını kontrol etmek ve eksikleri bulmak için kullanıldı.

**Telaffuz**

- [Wikimedia Commons](https://commons.wikimedia.org/) · İnsan sesleri; yalnızca çalındığında yüklenir.
- [Almanca Vikisözlük](https://de.wiktionary.org/), [İngilizce Vikisözlük](https://en.wiktionary.org/) · CC BY-SA 4.0 · Hangi kaydın hangi kelimeye ait olduğunu gösterir.

Vikisözlük verileri [Kaikki.org](https://kaikki.org/) aracılığıyla alınır. Tam kaynak bilgileri ve atıflar uygulamada **Ayarlar → Kaynaklar ve Lisanslar** sayfasındadır.

## Lisans

- **Vosli'nin kendi kodu** · Copyright (c) 2026-2027 Kaan Demir · [AGPL-3.0-only](LICENSE)
- **İsim, logo ve tilki** · Yazılım lisansına dahil değildir, tüm hakları saklıdır. Slogan, uygulama simgeleri, paylaşım görselleri ve kaynak dosyalardaki tilki çizimleri de buna girer. Bunları Vosli'nin değiştirilmemiş bir kopyasıyla birlikte paylaşabilir, adı bir çalışmanın nereden geldiğini belirtmek için kullanabilirsin. Değiştirilmiş bir sürümün kendi adı, logosu ve çizimleri olmalı; Vosli olduğu veya Vosli tarafından desteklendiği izlenimini vermemelidir.
- **Almanca sözlük ve telaffuz listeleri** · CC BY-SA 4.0 · [Almanca sözlük](public/dictionary/de/LICENSE.txt), [Almanca telaffuz](public/pronunciation/de/LICENSE.txt), [İngilizce telaffuz](public/pronunciation/en/LICENSE.txt)
- **İngilizce sözlük** · [ESDB](public/dictionary/en/LICENSE.txt)
- **Ses kayıtları** · Her birinin yazarı ve lisansı ayrıdır, kelimenin sayfasında gösterilir.
- **Google logosu** · Google'a aittir, yalnızca giriş düğmesinde kullanılır.
- **Kütüphaneler ve yazı tipi** · Kendi lisanslarını korur; her derlemenin `third-party-licenses.txt` dosyasında listelenir.

Dil verilerinin lisans metinleri her kopyayla birlikte kalmalıdır.

<div align="center">
  <p><a href="https://heykaan.dev">heykaan.dev</a> tarafından geliştirildi.</p>
</div>
