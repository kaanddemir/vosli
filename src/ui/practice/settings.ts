import { hasArticles, type LearningLanguage } from '../../core/languages/capabilities';
import { ALL_WORDS } from '../../core/practice/selection';
import type { PracticeSettings } from '../../core/practice/session';
import type { PracticeData } from '../../data/practice';
import { DEFAULT_SETTINGS } from '../components/PracticeSetup';
import { readSavedSettings } from '../practiceStorage';

/** The settings used last time, as far as they are still possible. */
export function restoreSettings(data: PracticeData, language: LearningLanguage): PracticeSettings {
  const saved = readSavedSettings(language) as Partial<PracticeSettings> | null;
  if (!saved || typeof saved !== 'object') return DEFAULT_SETTINGS;
  const known = new Set(data.collections.map((item) => item.collection.id));
  const modes = hasArticles(language) ? (['to_word', 'to_meaning', 'article', 'mixed'] as const) : (['to_word', 'to_meaning', 'mixed'] as const);
  const mode = modes.find((item) => item === saved.mode) ?? DEFAULT_SETTINGS.mode;
  const count = saved.count === null || saved.count === 10 || saved.count === 20 || saved.count === 50 ? saved.count : DEFAULT_SETTINGS.count;
  const collectionIds = Array.isArray(saved.scope?.collectionIds) ? saved.scope.collectionIds.filter((id) => known.has(id)) : [];
  const favorites = saved.scope?.favorites === true;
  const difficult = saved.scope?.difficult === true;
  const scope = favorites || difficult || collectionIds.length > 0 ? { all: false, favorites, difficult, collectionIds } : ALL_WORDS;
  return { mode, count, scope, includeFlagged: saved.includeFlagged === true };
}

/** Drops collections deleted since the choice was made, and difficult words once none is left. The same object when nothing changed. */
export function withKnownScope(settings: PracticeSettings, data: PracticeData): PracticeSettings {
  const known = new Set(data.collections.map((item) => item.collection.id));
  const collectionIds = settings.scope.collectionIds.filter((id) => known.has(id));
  const difficult = settings.scope.difficult && data.difficult.size > 0;
  if (collectionIds.length === settings.scope.collectionIds.length && difficult === settings.scope.difficult) return settings;
  const scope = settings.scope.favorites || difficult || collectionIds.length > 0 ? { ...settings.scope, difficult, collectionIds } : ALL_WORDS;
  return { ...settings, scope };
}
