import type { RecordingLanguage } from '../core/languages/capabilities';

/** The paths the app reads each language's recordings and credits from. */
export const AUDIO_FILES: Readonly<Record<RecordingLanguage, { recordings: string; credits: string }>> = {
  de: { recordings: 'dictionary/de/lemmas.txt', credits: 'pronunciation/de/credits.txt' },
  en: { recordings: 'pronunciation/en/recordings.txt', credits: 'pronunciation/en/credits.txt' },
};
