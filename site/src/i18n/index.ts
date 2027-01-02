import { de } from './de';
import { en, type Strings } from './en';
import { tr } from './tr';

export type Lang = 'en' | 'tr' | 'de';
export const LANGS: readonly Lang[] = ['en', 'tr', 'de'];
export const NAMES: Record<Lang, string> = { en: 'English', tr: 'Türkçe', de: 'Deutsch' };
export const STRINGS: Record<Lang, Strings> = { en, tr, de };
export type { Strings };
