import type { Article } from '../core/identity';

/**
 * A1 Essentials: a small starter set of everyday German, so a new learner has something to practise on the first
 * day. It is Vosli's own selection. Every word is a headword of the Goethe-Institut's Goethe-Zertifikat A1:
 * Start Deutsch 1 Wortliste, which was used as the reference for level, spelling, articles and plurals. It is not
 * an official Goethe-Institut product, nor the complete exam vocabulary; the meanings are Vosli's own.
 * Once added, the words are ordinary words in an ordinary collection: the learner edits or removes them as any other.
 *
 * Meanings are given in English and Turkish, and the learner picks one when adding the set. Several meanings of
 * one word are separate entries, as they would be when typed with commas.
 */
export interface StarterEntry {
  lemma: string;
  article: Article | null;
  plural: string | null;
  en: readonly string[];
  tr: readonly string[];
}

export type StarterMeaningLanguage = 'en' | 'tr';
export const STARTER_MEANING_LANGUAGES: readonly StarterMeaningLanguage[] = ['en', 'tr'];

const noun = (article: Article, lemma: string, plural: string | null, en: string | string[], tr: string | string[]): StarterEntry => ({
  lemma,
  article,
  plural,
  en: typeof en === 'string' ? [en] : en,
  tr: typeof tr === 'string' ? [tr] : tr,
});

const word = (lemma: string, en: string | string[], tr: string | string[]): StarterEntry => ({
  lemma,
  article: null,
  plural: null,
  en: typeof en === 'string' ? [en] : en,
  tr: typeof tr === 'string' ? [tr] : tr,
});

export const A1_ESSENTIALS: readonly StarterEntry[] = [
  // Greetings and small words
  word('hallo', 'hello', 'merhaba'),
  word('Guten Morgen', 'good morning', 'günaydın'),
  word('Guten Tag', 'good day', 'iyi günler'),
  word('Guten Abend', 'good evening', 'iyi akşamlar'),
  word('Auf Wiedersehen', 'goodbye', ['hoşça kalın', 'görüşmek üzere']),
  word('tschüss', 'bye', ['hoşça kal', 'görüşürüz']),
  word('danke', 'thank you', ['teşekkürler', 'sağ ol']),
  word('bitte', ['please', "you're welcome"], ['lütfen', 'rica ederim']),
  word('ja', 'yes', 'evet'),
  word('nein', 'no', 'hayır'),
  noun('die', 'Entschuldigung', 'Entschuldigungen', ['excuse me', 'apology'], ['affedersiniz', 'özür']),

  // People and family
  noun('der', 'Mann', 'Männer', ['man', 'husband'], ['adam', 'koca']),
  noun('die', 'Frau', 'Frauen', ['woman', 'wife'], ['kadın', 'eş']),
  noun('das', 'Kind', 'Kinder', 'child', 'çocuk'),
  noun('die', 'Familie', 'Familien', 'family', 'aile'),
  noun('die', 'Mutter', 'Mütter', 'mother', 'anne'),
  noun('der', 'Vater', 'Väter', 'father', 'baba'),
  noun('der', 'Bruder', 'Brüder', 'brother', 'erkek kardeş'),
  noun('die', 'Schwester', 'Schwestern', 'sister', 'kız kardeş'),
  noun('die', 'Tochter', 'Töchter', 'daughter', 'kız evlat'),
  noun('der', 'Freund', 'Freunde', 'friend', 'arkadaş'),
  noun('der', 'Name', 'Namen', 'name', ['isim', 'ad']),
  noun('die', 'Adresse', 'Adressen', 'address', 'adres'),
  noun('der', 'Geburtstag', 'Geburtstage', 'birthday', 'doğum günü'),

  // Home
  noun('das', 'Haus', 'Häuser', 'house', 'ev'),
  noun('die', 'Wohnung', 'Wohnungen', ['apartment', 'flat'], 'daire'),
  noun('das', 'Zimmer', 'Zimmer', 'room', 'oda'),
  noun('die', 'Küche', 'Küchen', 'kitchen', 'mutfak'),
  noun('das', 'Bad', 'Bäder', 'bathroom', 'banyo'),
  noun('die', 'Toilette', 'Toiletten', 'toilet', 'tuvalet'),
  noun('der', 'Tisch', 'Tische', 'table', 'masa'),
  noun('das', 'Bett', 'Betten', 'bed', 'yatak'),
  noun('der', 'Schlüssel', 'Schlüssel', 'key', 'anahtar'),

  // Food and drink
  noun('das', 'Essen', null, ['food', 'meal'], 'yemek'),
  noun('das', 'Frühstück', null, 'breakfast', 'kahvaltı'),
  noun('das', 'Wasser', null, 'water', 'su'),
  noun('der', 'Kaffee', null, 'coffee', 'kahve'),
  noun('der', 'Tee', null, 'tea', 'çay'),
  noun('die', 'Milch', null, 'milk', 'süt'),
  noun('der', 'Saft', 'Säfte', 'juice', 'meyve suyu'),
  noun('das', 'Bier', null, 'beer', 'bira'),
  noun('das', 'Brot', 'Brote', 'bread', 'ekmek'),
  noun('das', 'Brötchen', 'Brötchen', 'bread roll', 'küçük ekmek'),
  noun('die', 'Butter', null, 'butter', 'tereyağı'),
  noun('das', 'Ei', 'Eier', 'egg', 'yumurta'),
  noun('das', 'Fleisch', null, 'meat', 'et'),
  noun('der', 'Fisch', 'Fische', 'fish', 'balık'),
  noun('die', 'Kartoffel', 'Kartoffeln', 'potato', 'patates'),
  noun('das', 'Gemüse', null, 'vegetables', 'sebze'),
  noun('das', 'Obst', null, 'fruit', 'meyve'),
  noun('der', 'Apfel', 'Äpfel', 'apple', 'elma'),
  noun('der', 'Hunger', null, 'hunger', 'açlık'),
  noun('der', 'Durst', null, 'thirst', 'susuzluk'),

  // Town and travel
  noun('die', 'Stadt', 'Städte', ['city', 'town'], 'şehir'),
  noun('die', 'Straße', 'Straßen', 'street', ['sokak', 'cadde']),
  noun('der', 'Bahnhof', 'Bahnhöfe', 'train station', 'tren istasyonu'),
  noun('die', 'Haltestelle', 'Haltestellen', 'stop', 'durak'),
  noun('der', 'Zug', 'Züge', 'train', 'tren'),
  noun('der', 'Bus', 'Busse', 'bus', 'otobüs'),
  noun('das', 'Auto', 'Autos', 'car', 'araba'),
  noun('der', 'Flughafen', 'Flughäfen', 'airport', 'havalimanı'),
  noun('die', 'Fahrkarte', 'Fahrkarten', 'ticket', 'bilet'),
  noun('das', 'Hotel', 'Hotels', 'hotel', 'otel'),
  noun('das', 'Restaurant', 'Restaurants', 'restaurant', 'restoran'),
  noun('das', 'Geschäft', 'Geschäfte', 'shop', ['dükkân', 'mağaza']),
  noun('das', 'Kino', 'Kinos', 'cinema', 'sinema'),
  noun('der', 'Arzt', 'Ärzte', 'doctor', 'doktor'),
  noun('der', 'Urlaub', null, ['holiday', 'vacation'], 'tatil'),

  // Work and school
  noun('die', 'Arbeit', 'Arbeiten', 'work', 'iş'),
  noun('der', 'Beruf', 'Berufe', ['profession', 'job'], 'meslek'),
  noun('die', 'Schule', 'Schulen', 'school', 'okul'),
  noun('der', 'Lehrer', 'Lehrer', 'teacher', 'öğretmen'),
  noun('das', 'Buch', 'Bücher', 'book', 'kitap'),
  noun('die', 'Sprache', 'Sprachen', 'language', 'dil'),
  noun('das', 'Wort', 'Wörter', 'word', 'kelime'),
  noun('die', 'Frage', 'Fragen', 'question', 'soru'),
  noun('das', 'Telefon', 'Telefone', 'telephone', 'telefon'),
  noun('das', 'Handy', 'Handys', 'mobile phone', 'cep telefonu'),
  noun('das', 'Geld', null, 'money', 'para'),

  // Time
  noun('die', 'Zeit', null, 'time', ['zaman', 'vakit']),
  noun('der', 'Tag', 'Tage', 'day', 'gün'),
  noun('die', 'Woche', 'Wochen', 'week', 'hafta'),
  noun('das', 'Wochenende', 'Wochenenden', 'weekend', 'hafta sonu'),
  noun('der', 'Monat', 'Monate', 'month', 'ay'),
  noun('das', 'Jahr', 'Jahre', 'year', 'yıl'),
  noun('die', 'Stunde', 'Stunden', 'hour', 'saat'),
  noun('die', 'Minute', 'Minuten', 'minute', 'dakika'),
  noun('der', 'Morgen', null, 'morning', 'sabah'),
  noun('der', 'Abend', 'Abende', 'evening', 'akşam'),
  noun('die', 'Nacht', 'Nächte', 'night', 'gece'),
  noun('der', 'Montag', 'Montage', 'Monday', 'pazartesi'),
  noun('der', 'Dienstag', 'Dienstage', 'Tuesday', 'salı'),
  noun('der', 'Mittwoch', 'Mittwoche', 'Wednesday', 'çarşamba'),
  noun('der', 'Donnerstag', 'Donnerstage', 'Thursday', 'perşembe'),
  noun('der', 'Freitag', 'Freitage', 'Friday', 'cuma'),
  noun('der', 'Samstag', 'Samstage', 'Saturday', 'cumartesi'),
  noun('der', 'Sonntag', 'Sonntage', 'Sunday', 'pazar'),
  word('heute', 'today', 'bugün'),
  word('morgen', 'tomorrow', 'yarın'),
  word('gestern', 'yesterday', 'dün'),
  word('jetzt', 'now', 'şimdi'),
  word('immer', 'always', 'her zaman'),
  word('oft', 'often', 'sık sık'),

  // Around us
  noun('das', 'Wetter', null, 'weather', 'hava'),
  noun('die', 'Sonne', null, 'sun', 'güneş'),
  noun('der', 'Regen', null, 'rain', 'yağmur'),
  noun('der', 'Hund', 'Hunde', 'dog', 'köpek'),
  word('hier', 'here', 'burada'),
  word('dort', 'there', 'orada'),
  word('links', 'left', 'solda'),
  word('rechts', 'right', 'sağda'),

  // Verbs
  word('sein', 'to be', 'olmak'),
  word('haben', 'to have', 'sahip olmak'),
  word('machen', ['to do', 'to make'], 'yapmak'),
  word('gehen', ['to go', 'to walk'], ['gitmek', 'yürümek']),
  word('kommen', 'to come', 'gelmek'),
  word('fahren', ['to drive', 'to travel'], ['araçla gitmek', 'sürmek']),
  word('wohnen', 'to live', ['oturmak', 'yaşamak']),
  word('heißen', 'to be called', 'adı olmak'),
  word('sprechen', 'to speak', 'konuşmak'),
  word('sagen', 'to say', 'söylemek'),
  word('fragen', 'to ask', 'sormak'),
  word('antworten', 'to answer', 'cevap vermek'),
  word('lernen', 'to learn', 'öğrenmek'),
  word('arbeiten', 'to work', 'çalışmak'),
  word('essen', 'to eat', 'yemek yemek'),
  word('trinken', 'to drink', 'içmek'),
  word('kochen', 'to cook', 'yemek pişirmek'),
  word('schlafen', 'to sleep', 'uyumak'),
  word('aufstehen', 'to get up', 'kalkmak'),
  word('kaufen', 'to buy', 'satın almak'),
  word('einkaufen', 'to go shopping', 'alışveriş yapmak'),
  word('bezahlen', 'to pay', 'ödemek'),
  word('kosten', 'to cost', 'fiyatı olmak'),
  word('brauchen', 'to need', 'ihtiyaç duymak'),
  word('möchten', 'would like', 'arzu etmek'),
  word('mögen', 'to like', ['sevmek', 'hoşlanmak']),
  word('sehen', 'to see', 'görmek'),
  word('hören', ['to hear', 'to listen'], ['duymak', 'dinlemek']),
  word('lesen', 'to read', 'okumak'),
  word('schreiben', 'to write', 'yazmak'),
  word('spielen', 'to play', 'oynamak'),
  word('verstehen', 'to understand', 'anlamak'),
  word('wissen', 'to know', 'bilmek'),
  word('kennen', 'to be familiar with', 'tanımak'),
  word('finden', 'to find', 'bulmak'),
  word('suchen', 'to look for', 'aramak'),
  word('geben', 'to give', 'vermek'),
  word('nehmen', 'to take', 'almak'),
  word('bekommen', ['to get', 'to receive'], 'elde etmek'),
  word('helfen', 'to help', 'yardım etmek'),
  word('warten', 'to wait', 'beklemek'),
  word('öffnen', 'to open', 'açmak'),
  word('anrufen', 'to call', 'telefon etmek'),
  word('können', ['can', 'to be able to'], 'yapabilmek'),
  word('müssen', ['must', 'to have to'], 'zorunda olmak'),
  word('wollen', 'to want', 'istemek'),

  // Describing things
  word('gut', 'good', 'iyi'),
  word('schlecht', 'bad', 'kötü'),
  word('groß', ['big', 'tall'], ['büyük', 'uzun boylu']),
  word('klein', 'small', 'küçük'),
  word('neu', 'new', 'yeni'),
  word('alt', 'old', ['eski', 'yaşlı']),
  word('jung', 'young', 'genç'),
  word('schön', ['beautiful', 'nice'], 'güzel'),
  word('teuer', 'expensive', 'pahalı'),
  word('billig', 'cheap', 'ucuz'),
  word('schnell', 'fast', 'hızlı'),
  word('langsam', 'slow', 'yavaş'),
  word('leicht', ['easy', 'light'], ['kolay', 'hafif']),
  word('schwer', ['difficult', 'heavy'], ['zor', 'ağır']),
  word('kalt', 'cold', 'soğuk'),
  word('richtig', 'correct', 'doğru'),
  word('falsch', 'wrong', 'yanlış'),
  word('wichtig', 'important', 'önemli'),
  word('frei', ['free', 'vacant'], ['boş', 'serbest']),
  word('kaputt', 'broken', 'bozuk'),
  word('müde', 'tired', 'yorgun'),
  word('krank', ['ill', 'sick'], 'hasta'),
  word('viel', ['much', 'a lot'], 'çok'),
  word('wenig', ['little', 'few'], 'az'),

  // Numbers
  word('eins', 'one', 'bir'),
  word('zwei', 'two', 'iki'),
  word('drei', 'three', 'üç'),
  word('vier', 'four', 'dört'),
  word('fünf', 'five', 'beş'),
  word('sechs', 'six', 'altı'),
  word('sieben', 'seven', 'yedi'),
  word('acht', 'eight', 'sekiz'),
  word('neun', 'nine', 'dokuz'),
  word('zehn', 'ten', 'on'),
  word('elf', 'eleven', 'on bir'),
  word('zwölf', 'twelve', 'on iki'),
  word('zwanzig', 'twenty', 'yirmi'),
  word('hundert', 'a hundred', 'yüz'),
];
