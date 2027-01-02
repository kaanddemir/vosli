import type { LearningLanguage } from './capabilities';
import { german } from './de/rules';
import { english } from './en/rules';
import { other } from './other/rules';
import type { LanguageRules } from './rules';

const RULES: Readonly<Record<LearningLanguage, LanguageRules>> = { de: german, en: english, other };

export const rulesOf = (language: LearningLanguage): LanguageRules => RULES[language];
