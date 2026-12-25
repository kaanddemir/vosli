import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { LearningLanguage } from '../core/learningLanguage';

/**
 * The learning language every screen reads and writes: the active workspace. It comes from meta.learningLanguage,
 * read once the database is open, and changes only through the switcher, the first-start welcome or a restore. It
 * never follows the interface language.
 */
interface Workspace {
  language: LearningLanguage;
  /** Saves the choice and starts every screen over in that language. Refused while work would be lost. */
  /** Resolves true once switched; false when nothing changed (already open, or something here is busy). */
  switchTo: (language: LearningLanguage) => Promise<boolean>;
}

export const WorkspaceContext = createContext<Workspace>({ language: 'de', switchTo: async () => false });

export const useWorkspace = (): Workspace => useContext(WorkspaceContext);
export const useLearningLanguage = (): LearningLanguage => useContext(WorkspaceContext).language;

/** Text of a language the app does not know: HTML's own way of saying so. */
const UNKNOWN = '';

/** The language of a workspace's words, for assistive technology. */
export const wordLang = (language: LearningLanguage): string => (language === 'other' ? UNKNOWN : language);

/**
 * The language a learner's meanings are written in. German workspaces have always held Turkish meanings, and keep
 * saying so. Nothing says what an English one's are, so they are read as the page around them. In the Other
 * workspace either side may be in any script.
 */
export const meaningLang = (language: LearningLanguage): string | undefined => (language === 'de' ? 'tr' : language === 'other' ? UNKNOWN : undefined);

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
