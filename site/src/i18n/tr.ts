import { LINKS, type Strings } from './en';

export const tr: Strings = {
  title: 'Vosli: Kişisel Kelime Ezberleme Uygulaması',
  description: 'Öğreneceğin kelimeleri, hangi dilde olursa olsun, sen seç. Tek tek ekle veya listeni içe aktar, koleksiyonlara ayır; kartlarla, yazarak ve testle çalış.',
  skip: 'İçeriğe geç',
  nav: { label: 'Sayfa', how: 'Nasıl çalışır', languages: 'Diller', questions: 'Sorular' },
  language: 'Dil',
  open: 'Vosli’yi aç',
  signIn: 'Giriş yap',
  start: 'Kelimelerinle başla',
  slogan: 'Senin kelimelerin. Senin yolun.',
  tagline: 'Kişisel kelime uygulaması.',
  imageAlt: 'Vosli tilkisi, birçok dilde yazılmış soluk kelimelerin arasında göz kırpıyor. Yanında “Senin kelimelerin. Senin yolun.” ve “Kişisel kelime uygulaması” yazıyor.',
  hero: {
    kind: 'Kişisel kelime uygulaması. Öğrenmek istediğin kelimeleri ekle veya listeni içe aktar, sevdiğin şekilde çalışıp ezberle.',
    note: 'Kullanımı ücretsiz. Başlamak için hesap gerekmez.',
  },
  maintenance: { status: 'Bakımda', title: 'Yakında döneceğiz.', note: 'Vosli şu an bakımda, yakında geri dönecek. Kelimelerin cihazında duruyor.' },
  demo: {
    title: 'Tek bir kelimeyle dene',
    word: 'Aklımda kalsın',
    wordValue: 'curiosity',
    wordHint: 'kelimen',
    meaning: 'Anlamı',
    meaningValue: 'Daha fazlasını öğrenme isteği.',
    meaningHint: 'ne demek',
    ask: 'Bana sor',
    or: 'İstersen yerine kendi kelimeni yaz.',
    question: 'Hangi kelimenin anlamı bu?',
    answer: 'Cevabını yaz',
    check: 'Kontrol et',
    show: 'Cevabı göster',
    again: 'Başka bir kelime dene',
    correct: 'Doğru',
    correctAnswer: 'Doğru cevap:',
  },
  how: {
    title: 'Bütün kelimelerin tek bir sakin yerde',
    text: 'Dersten, kitaptan, diziden ya da işten. Kelimelerini kendi anlamlarınla ekle, koleksiyonlara ayır.',
    screens: {
      import: { text: 'Listeni getir', alt: 'Vosli’de kaydetmeden önce kontrol edilen bir kelime listesi.' },
      collections: { text: 'İstediğin gibi düzenle', alt: 'Vosli’de koleksiyonlar: Kafede, Şarkılardan, Seyahat ve Kitabım.' },
      correct: { text: 'Cevabı yaz', alt: 'Vosli, anlamı “Daha fazlasını öğrenme isteği” olan kelimeyi soruyor. Yazılan curiosity cevabı doğru.' },
      flash: { text: 'Ya da kartları çevir', alt: 'Vosli’de bir kart: luna ve anlamı, ay.' },
    },
  },
  review: {
    title: 'Kelimeler doğru zamanda geri gelir',
    text: 'Akıllı tekrar her kelimeyi zamanı gelince yeniden sorar. Günde kaç yeni kelime istediğini sen seçersin. Bir gün ara ver, kelimelerin seni bekler.',
    alt: 'Tekrar planı: sıradaki oturumda 20 soru ve geçmiş çalışma günlerini gösteren bir takvim.',
  },
  languages: {
    title: 'Her dilin kelimelerine yer var',
    items: {
      german: { title: 'Almanca', text: 'Kendi isimlerinle der, die ve das çalış. Olası hatalar için uyarı al, birçok kelimeyi dinle, hazır A1, A2 veya B1 koleksiyonuyla başla.' },
      english: { title: 'İngilizce', text: 'Olası yazım hataları için uyarı al. Amerikan ve İngiliz yazımı da kabul edilir. Birçok kelimeyi dinle, hazır A1, A2 veya B1 koleksiyonuyla başla.' },
      other: { title: 'Diğer bütün diller', text: 'Kendi kelimelerini hangi alfabeyle olursa olsun ekle, düzenle, çalış ve tekrar et.' },
    },
  },
  questions: {
    title: 'Sorular',
    items: [
      { question: 'Hangi dillerde kelime çalışabilirim?', answer: 'Hepsinde. Kendi kelimelerini ve anlamlarını ekler, çalışır ve tekrar edersin. Almanca ve İngilizcede ayrıca ses kayıtları, hazır başlangıç koleksiyonları ve olası hatalar için uyarılar var. Almancada artikel de çalışabilirsin.' },
      { question: 'Ücretsiz mi? Hesap gerekiyor mu?', answer: 'Vosli ücretsiz ve hesap gerektirmez. Aynı kelimeleri birden fazla cihazda kullanmak istersen Google ile hesap açabilirsin.' },
      { question: 'Kendi kelime listemi aktarabilir miyim?', answer: 'Evet. Listeni yapıştır ya da metin, CSV veya PDF dosyası seç. Her satırda bir kelime ve anlamı olsun. Kaydetmeden önce hepsini kontrol edebilirsin. Taranmış PDF’ler okunamaz.' },
      { question: 'Kelimelerim ve ilerlemem nerede saklanıyor?', answer: 'Kullandığın cihazda, tarayıcında. Hesabın yoksa bize gönderilmez. Hesabın varsa hesabında da saklanır. Tarayıcı verilerini temizlersen cihazdan silinir, bu yüzden ara sıra yedek indir.' },
      { question: 'Aynı kelimeleri telefonumda ve bilgisayarımda kullanabilir miyim?', answer: 'Evet. İkisinde de aynı Google hesabıyla giriş yap; kelimelerin, koleksiyonların ve öğrenme ilerlemen cihazların arasında eşitlenir. Hesapsız kullanıyorsan birinde yedek indirip diğerinde geri yükleyebilirsin. Yedek, oradaki kelimelerin ve ilerlemenin yerini alır.' },
      { question: 'Vosli’yi telefonuma veya bilgisayarıma yükleyebilir miyim?', answer: 'Evet. Telefonda tarayıcının menüsünden ana ekrana ekle. Bilgisayarda Chrome, Edge veya Safari ile yükle. iPhone, iPad ve Safari’de yüklenen uygulama boş başlar, bu yüzden kelime eklemeden önce yükle.' },
      { question: 'İnternetsiz çalışır mı?', answer: 'Evet. İnternet varken bir kez aç ve yüklenmesini bekle. Sonrasında yalnızca ses kayıtları, giriş ve eşitleme için internet gerekir.' },
    ],
  },
  missing: { title: 'Bu sayfayı bulamadık.', text: 'Adres yanlış olabilir ya da sayfa taşınmış olabilir.', home: 'Ana sayfaya dön' },
  footer: { label: 'Alt menü', privacy: 'Gizlilik', github: 'GitHub’daki proje' },
  privacy: {
    title: 'Gizlilik',
    description: 'Vosli neleri saklar, bunlar nerede durur ve cihazından hangi istekler çıkar.',
    intro: 'Vosli’yi hesap açmadan kullanabilirsin. O zaman kelimelerin yalnızca cihazında durur. Hesap açarsan internette de saklanır ve tüm cihazlarında görünür.',
    updated: 'Son güncelleme: 2 Ocak 2027',
    sections: [
      {
        title: 'Cihazında',
        paragraphs: [
          'Kelimelerin, koleksiyonların, ilerlemen, ayarların ve yarım kalan oturumun tarayıcında saklanır. Bir dosyayı içe aktarırsan adı, kelimelerin dosyadaki yeri ve düzelttiğin satırların ilk hâli de saklanır. Hepsi yalnızca uygulamanın çalışması içindir.',
          'Hesabın yoksa bunları göremeyiz ve senin için geri getiremeyiz. Tarayıcında sitenin verilerini temizlersen kelimelerin silinir. Aynı tarayıcı profilini kullanan herkes onları görebilir.',
        ],
      },
      {
        title: 'Hesap açarsan',
        paragraphs: [
          'Google ile giriş yaparsın. Bize e-posta adresin ve Google hesabını tanıtan bir numara gelir; şifren, adın ve fotoğrafın gelmez. Bunları yalnızca Vosli hesabın için kullanırız. Google, Vosli’yi kullandığını öğrenir ve IP adresin gibi teknik bilgileri alır.',
          'Kelimelerin, koleksiyonların ve ilerlemen, hizmet sağlayıcımız Supabase’de, Almanya’da saklanır. Günlük hedefin, gizlediğin uyarılar, içe aktardığın dosyaların bilgileri ve hesabının ne zaman açılıp en son ne zaman kullanıldığı da orada durur.',
          'Supabase, IP adresin gibi teknik bilgileri de alır; girişinle birlikte ve kendi kayıtlarında saklar. Hizmet aşırı yüklenmesin diye her hesabın ne kadar kullanıldığını sayarız. Hesabındaki verileri teknik olarak okuyabiliriz, ama bunu yalnızca yardım istersen veya hizmeti onarmamız gerekirse yaparız.',
          'Girişin açık kalsın diye tarayıcın e-posta adresini ve bir anahtarı saklar. Çıkış yapınca bunlar silinir. Giriş sırasında, Supabase’i botlardan koruyan Cloudflare bir çerez kaydedebilir. Bu çerez 30 dakika kullanılmazsa silinir, biz onu kullanmayız.',
        ],
        links: [
          { text: 'Google’ın gizlilik politikası', href: LINKS.googlePrivacy },
          { text: 'Supabase’in gizlilik politikası (İngilizce)', href: LINKS.supabasePrivacy },
        ],
      },
      {
        title: 'Verilerini silmek',
        paragraphs: [
          'Hesabını uygulamadan silebilirsin. E-posta adresin ve hesabında sakladığın her şey silinir. Yedeğini tutmadığımız için bu geri alınamaz. Supabase’in giriş kayıtları gibi teknik kayıtları kalabilir. Google hesabın ve cihazlarındaki kelimeler durur.',
          'Ayarlar’daki “Tüm verileri sıfırla” bu cihazdaki kelimelerini ve ayarlarını siler. Yalnızca uygulama dili kalır. Giriş yaptıysan hesabını da boşaltmayı seçebilirsin. İndirdiğin yedekler etkilenmez.',
        ],
      },
      {
        title: 'Yedekler ve içe aktarma',
        paragraphs: [
          'Yedek, kelimelerini ve ilerlemeni içeren, senin indirdiğin bir dosyadır. Açan herkes okuyabilir. Yedekler ve içe aktardığın dosyalar cihazında okunur, dosyanın kendisi bize gönderilmez. Giriş yaptıysan içe aktardığın kelimeler hesabına da eklenir. Yedekten geri yüklerken buna sen karar verirsin.',
        ],
      },
      {
        title: 'Ses kayıtları',
        paragraphs: [
          'Bir kelimeyi dinlediğinde kayıt Wikimedia Commons’tan gelir. Wikimedia IP adresini, hangi kaydı istediğini ve bu sitenin adresi gibi teknik bilgileri alır. Çerez kullanılmaz. Sen bir kelimeyi dinlemeden veya dinleme pratiğine başlamadan bağlantı kurulmaz.',
        ],
        links: [
          { text: 'Wikimedia’nın gizlilik politikası (İngilizce)', href: LINKS.wikimediaPrivacy },
        ],
      },
      {
        title: 'Bu site',
        paragraphs: [
          'Site ve uygulama GitHub Pages’te barınır. GitHub, ziyaretçilerin IP adreslerini güvenlik için saklar. Biz ziyaretçi kaydı tutmayız; analiz aracı, reklam veya kendi çerezlerimizi kullanmayız. Ana sayfada denediğin kelime kaydedilmez.',
        ],
        links: [
          { text: 'GitHub’ın gizlilik bildirimi (İngilizce)', href: LINKS.githubPrivacy },
        ],
      },
      {
        title: 'Nedenler ve hakların',
        paragraphs: [
          'Hesap verilerini, istediğin hesabı sana sunmak ve hizmeti güvende tutmak için kullanırız. IP adresin, siteyi ve ses kayıtlarını sana ulaştırmak ve bu hizmetleri güvende tutmak için otomatik olarak işlenir. Bunun hukuki dayanağı meşru menfaattir.',
          'GitHub, Wikimedia, Google ve Supabase verileri ABD’de ve başka ülkelerde de işleyebilir. Supabase Singapur merkezlidir. Verileri ne kadar sakladıkları hakkında kendi politikalarında bilgi bulabilirsin.',
          'Yaşadığın yere göre KVKK (6698 sayılı Kişisel Verilerin Korunması Kanunu) veya GDPR gibi yasalar sana haklar tanır. Verilerinin işlenip işlenmediğini öğrenmeyi, onlara erişmeyi, düzeltilmelerini, silinmelerini, işlenmelerinin kısıtlanmasını veya aktarılmalarını isteyebilir, kullanılmalarına itiraz edebilirsin. Türkiye’de Kişisel Verileri Koruma Kurulu’na, başka bir ülkede oradaki veri koruma kurumuna şikâyette bulunabilirsin.',
        ],
      },
      {
        title: 'İletişim',
        paragraphs: [
          'Vosli’den Kaan Demir sorumludur. Gizlilikle ilgili soruların ve taleplerin için bize e-posta yaz. Adresini ve mesajını yalnızca talebin için kullanırız. Posta kutusu Gmail’de olduğu için bunları Google da işler.',
        ],
        links: [
          { text: 'heykaan.dev@gmail.com', href: LINKS.email },
        ],
      },
    ],
  },
};
