/** The shape every language follows: `tsc` stops a build where one of them misses a text. */
export interface Strings {
  title: string;
  description: string;
  skip: string;
  nav: { label: string; how: string; languages: string; questions: string };
  language: string;
  open: string;
  signIn: string;
  start: string;
  slogan: string;
  tagline: string;
  /** What the sharing image of this language shows, `vosli-general`. */
  imageAlt: string;
  hero: { kind: string; note: string };
  /** Shown instead of the ways into the app during maintenance. The title is for the app's own address, which has no page meanwhile. */
  maintenance: { status: string; title: string; note: string };
  demo: {
    title: string;
    word: string;
    wordValue: string;
    wordHint: string;
    meaning: string;
    meaningValue: string;
    meaningHint: string;
    ask: string;
    or: string;
    question: string;
    answer: string;
    check: string;
    show: string;
    again: string;
    correct: string;
    /** Followed by the word itself. */
    correctAnswer: string;
  };
  how: { title: string; text: string; screens: Record<'import' | 'collections' | 'correct' | 'flash', { text: string; alt: string }> };
  review: { title: string; text: string; alt: string };
  languages: { title: string; items: { german: Item; english: Item; other: Item } };
  questions: { title: string; items: Question[] };
  /** The page for an address that does not exist. */
  missing: { title: string; text: string; home: string };
  footer: { label: string; privacy: string; github: string };
  privacy: {
    title: string;
    description: string;
    intro: string;
    updated: string;
    sections: Section[];
  };
}
interface Item {
  title: string;
  text: string;
}
interface Question {
  question: string;
  answer: string;
}
interface Section {
  title: string;
  paragraphs: string[];
  links?: { text: string; href: string }[];
}

export const LINKS = {
  github: 'https://github.com/kaanddemir/vosli',
  email: 'mailto:heykaan.dev@gmail.com',
  wikimediaPrivacy: 'https://foundation.wikimedia.org/wiki/Policy:Privacy_policy',
  googlePrivacy: 'https://policies.google.com/privacy',
  supabasePrivacy: 'https://supabase.com/privacy',
  githubPrivacy: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement',
};

export const en: Strings = {
  title: 'Vosli: Vocabulary App for Your Own Words',
  description: 'Choose the words you want to learn, in any language. Add them yourself or import a list, sort them into collections and practice with flashcards, typing and tests.',
  skip: 'Skip to content',
  nav: { label: 'Page', how: 'How it works', languages: 'Languages', questions: 'Questions' },
  language: 'Language',
  open: 'Open Vosli',
  signIn: 'Sign in',
  start: 'Start with your words',
  slogan: 'Your words. Your way.',
  tagline: 'A personal vocabulary app.',
  imageAlt: 'The Vosli fox winks among pale words in many languages, next to “Your words. Your way.” and “A personal vocabulary app”.',
  hero: {
    kind: 'A personal vocabulary app. Add the words you want to learn or import your own list, and practice them the way you like.',
    note: 'Free to use. You don’t need an account to start.',
  },
  maintenance: { status: 'Maintenance', title: 'We’ll be back soon.', note: 'Vosli is being maintained and will be back soon. Your words stay on your device.' },
  demo: {
    title: 'Try it with one word',
    word: 'I want to remember',
    wordValue: 'curiosity',
    wordHint: 'your word',
    meaning: 'It means',
    meaningValue: 'A desire to learn or know more.',
    meaningHint: 'what it means',
    ask: 'Ask me',
    or: 'Or change it to a word of your own.',
    question: 'Which word means',
    answer: 'Type your answer',
    check: 'Check',
    show: 'Show answer',
    again: 'Try another word',
    correct: 'Correct',
    correctAnswer: 'Correct answer:',
  },
  how: {
    title: 'All your words, in one calm place',
    text: 'From class, a book, a series or work. Add your words with your own meanings and sort them into collections.',
    screens: {
      import: { text: 'Bring your list', alt: 'A list of words in Vosli, ready to check before saving.' },
      collections: { text: 'Sort it your way', alt: 'Collections in Vosli: At the café, From songs, Travel phrases and My book.' },
      correct: { text: 'Type the answer', alt: 'Vosli asks which word means a desire to learn or know more. The typed answer curiosity is marked correct.' },
      flash: { text: 'Or flip through flashcards', alt: 'A flashcard in Vosli shows luna and its meaning, moon.' },
    },
  },
  review: {
    title: 'Words come back at the right time',
    text: 'Smart Review brings each word back when it is due. Choose how many new words you want a day. Take a day off and your words will wait.',
    alt: 'The review plan: 20 questions in the next session, and a calendar of past study days.',
  },
  languages: {
    title: 'At home in any language',
    items: {
      german: { title: 'German', text: 'Practice der, die and das with your own nouns. Get warnings about likely mistakes, hear many words, and start with a ready-made A1, A2 or B1 collection.' },
      english: { title: 'English', text: 'Get warnings about likely typos. American and British spelling both count. Hear many words, and start with a ready-made A1, A2 or B1 collection.' },
      other: { title: 'Every other language', text: 'Add, organize, practice and review your own words, in any script.' },
    },
  },
  questions: {
    title: 'Questions',
    items: [
      { question: 'Which languages can I study?', answer: 'Any language. You add your own words and meanings, then practice and review them. German and English also have recordings, starter collections and warnings about likely mistakes. German has article practice too.' },
      { question: 'Is it free? Do I need an account?', answer: 'Vosli is free, and you don’t need an account. If you want the same words on several devices, you can create one with Google.' },
      { question: 'Can I import my own word list?', answer: 'Yes. Paste it, or choose a text, CSV or PDF file with a word and its meaning on each line. You can check everything before saving. Scanned PDFs can’t be read.' },
      { question: 'Where are my words and progress stored?', answer: 'In your browser, on the device you use. Without an account they are not sent to us. With one, they are also kept in your account. Clearing your browser data deletes them from the device, so download a backup now and then.' },
      { question: 'Can I use the same words on my phone and computer?', answer: 'Yes. Sign in with the same Google account on both, and your words, collections and learning progress are synced across your devices. Without an account, you can download a backup on one and restore it on the other. The backup replaces the words and progress there.' },
      { question: 'Can I install Vosli on my phone or computer?', answer: 'Yes. On a phone, add it to your home screen from the browser menu. On a computer, install it with Chrome, Edge or Safari. On iPhone, iPad and in Safari, the installed app starts empty, so install it before adding words.' },
      { question: 'Does it work offline?', answer: 'Yes. Open it once with a connection and let it load. After that, only recordings, signing in and syncing need the internet.' },
    ],
  },
  missing: { title: 'We can’t find this page.', text: 'The address may be wrong, or the page may have moved.', home: 'Back to home' },
  footer: { label: 'Footer', privacy: 'Privacy', github: 'Project on GitHub' },
  privacy: {
    title: 'Privacy',
    description: 'What Vosli stores, where it stays and which requests leave your device.',
    intro: 'You can use Vosli without an account. Your words then stay on your device. With an account, they are also kept online and appear on all your devices.',
    updated: 'Last updated: 2 January 2027',
    sections: [
      {
        title: 'On your device',
        paragraphs: [
          'Your words, collections, progress and settings are saved in your browser, with any session you haven’t finished. If you import a file, its name, where each word was found and the original text of rows you corrected are saved too. All of it is only there for the app to work.',
          'Without an account, we can’t see any of this or recover it for you. Clearing the site’s data in your browser deletes your words. Anyone who uses the same browser profile can see them.',
        ],
      },
      {
        title: 'If you create an account',
        paragraphs: [
          'You sign in with Google. We receive your email address and an ID for your Google account, but not your password, name or photo. We use them only for your Vosli account. Google learns that you use Vosli and receives technical details such as your IP address.',
          'Your words, collections and progress are stored with our provider Supabase, in Germany. So are your daily goal, the warnings you hid, the details of imported files, and when your account was created and last used.',
          'Supabase also receives technical details such as your IP address. It keeps them with your sign-in and in its own records. To protect the service from overload, we count how much each account uses it. We could technically read what is in your account, but do so only if you ask for help or we have to repair the service.',
          'To keep you signed in, your browser remembers your email address and a key. Signing out removes them. When you sign in, Cloudflare, which protects Supabase from bots, may save a cookie. It expires after 30 minutes without use, and we don’t use it.',
        ],
        links: [
          { text: 'Google’s privacy policy', href: LINKS.googlePrivacy },
          { text: 'Supabase’s privacy policy', href: LINKS.supabasePrivacy },
        ],
      },
      {
        title: 'Deleting your data',
        paragraphs: [
          'You can delete your account in the app. This removes your email address and everything you stored in the account. We keep no backup, so it can’t be undone. Supabase’s technical records, such as sign-ins, can remain. Your Google account and the words on your devices stay.',
          '“Reset all data” in Settings deletes the words and settings on this device. Only the app language stays. If you are signed in, you can choose to empty your account too. Backups you downloaded are not affected.',
        ],
      },
      {
        title: 'Backups and imports',
        paragraphs: [
          'A backup is a file you download with your words and progress. Anyone who opens it can read it. Backups and files you import are read on your device, and the file itself is never sent to us. If you are signed in, imported words are added to your account too. When you restore a backup, you choose.',
        ],
      },
      {
        title: 'Recordings',
        paragraphs: [
          'When you play a word, the recording comes from Wikimedia Commons. Wikimedia receives your IP address, which recording you asked for and technical details such as this website’s address. No cookies are used. There is no connection until you play a word or start listening practice.',
        ],
        links: [
          { text: 'Wikimedia’s privacy policy', href: LINKS.wikimediaPrivacy },
        ],
      },
      {
        title: 'This website',
        paragraphs: [
          'The website and the app are hosted on GitHub Pages. GitHub stores visitors’ IP addresses for security. We keep no records of visitors and use no analytics, advertising or cookies of our own. The word you try on the home page is not saved.',
        ],
        links: [
          { text: 'GitHub’s privacy statement', href: LINKS.githubPrivacy },
        ],
      },
      {
        title: 'Reasons and your rights',
        paragraphs: [
          'We use account data to provide the account you asked for and to keep the service secure. Your IP address is processed automatically to deliver the website and recordings and to keep these services secure. The legal basis is the legitimate interest in doing so.',
          'GitHub, Wikimedia, Google and Supabase can also process data in the United States and other countries. Supabase is based in Singapore. Their policies say more about how long they keep data.',
          'Depending on where you live, laws such as the GDPR or Türkiye’s KVKK give you rights. You can ask for access to your data, for its correction, deletion, restriction or transfer, and object to its use. You can also complain to a data protection authority, such as the one where you live.',
        ],
      },
      {
        title: 'Contact',
        paragraphs: [
          'Kaan Demir is responsible for Vosli. For privacy questions and requests, write to us by e-mail. We use your address and message only for your request. The inbox is with Gmail, so Google processes them too.',
        ],
        links: [
          { text: 'heykaan.dev@gmail.com', href: LINKS.email },
        ],
      },
    ],
  },
};
