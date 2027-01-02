import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { LearningLanguage } from '../core/languages/capabilities';

/**
 * The learning language every screen reads and writes: the active workspace. It comes from meta.learningLanguage,
 * read once the database is open, and changes only through the switcher, the first-start welcome or a restore. It
 * never follows the interface language.
 */
interface Workspace {
  language: LearningLanguage;
  /**
   * Saves the choice and starts every screen over in that language. True once switched; false when nothing changed,
   * because it was already open or something here would be lost.
   */
  switchTo: (language: LearningLanguage) => Promise<boolean>;
}

/** Null outside a workspace. Nothing is shown there that needs one, so asking for it is a mistake, never a language. */
export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('No learning language here: WorkspaceContext is missing');
  return workspace;
}
export const useLearningLanguage = (): LearningLanguage => useWorkspace().language;

/** Text of a language the app does not know: HTML's own way of saying so. */
const UNKNOWN = '';

/** The language of a workspace's words, for assistive technology. */
export const wordLang = (language: LearningLanguage): string => (language === 'other' ? UNKNOWN : language);

/**
 * The language a learner's meanings are written in. Nothing says which it is, so they are read as the page around
 * them. In the Other workspace either side may be in any script.
 */
const MEANING_LANG: Readonly<Record<LearningLanguage, string | undefined>> = { de: undefined, en: undefined, other: UNKNOWN };
export const meaningLang = (language: LearningLanguage): string | undefined => MEANING_LANG[language];

/** The attributes for a learner's text. Where its language is unknown so is its direction, which then follows its letters. */
export const textIn = (lang: string | undefined) => (lang === UNKNOWN ? ({ lang, dir: 'auto' } as const) : { lang });

/* ---------- Work that a switch would lose ---------- */

const holders = new Set<symbol>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of [...listeners]) listener();
};

/** True while any screen holds work a switch would lose: a study session, an import or an unsaved edit. */
export const isBusy = (): boolean => holders.size > 0;

export function onBusyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Holds the workspace in place while active is true, and lets go when it turns false or the screen goes. */
export function useBusy(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const token = Symbol('busy');
    holders.add(token);
    notify();
    return () => {
      holders.delete(token);
      notify();
    };
  }, [active]);
}

export function useIsBusy(): boolean {
  const [busy, setBusy] = useState(isBusy);
  useEffect(() => {
    setBusy(isBusy());
    return onBusyChange(() => setBusy(isBusy()));
  }, []);
  return busy;
}

/* ---------- Other tabs ---------- */

const CHANNEL = 'vosli.workspace';
/** A tab hears its own broadcast, and must not act on what it just did itself. */
const TAB = Math.random().toString(36);

/** Tells other tabs that the learning language or the first-start choice changed. They read meta again. */
export function announceWorkspaceChange(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(TAB);
  channel.close();
}

export function onWorkspaceChangeElsewhere(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    if (event.data !== TAB) listener();
  };
  return () => channel.close();
}
