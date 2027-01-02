import { useEffect, useMemo, useState } from 'preact/hooks';

export type Route = 'home' | 'dictionary' | 'word' | 'wordNew' | 'wordEdit' | 'collections' | 'collection' | 'practice' | 'review' | 'import' | 'settings' | 'sources' | 'account' | 'signIn';

/** A word or collection address carries its record id; a word opened from a collection also keeps that collection. */
export interface Place {
  route: Route;
  wordId?: string;
  collectionId?: string;
}

const STATIC: Record<string, Route> = {
  '': 'home',
  '/': 'home',
  '/dictionary': 'dictionary',
  '/dictionary/new': 'wordNew',
  '/collections': 'collections',
  '/practice': 'practice',
  '/review': 'review',
  '/import': 'import',
  '/settings': 'settings',
  '/settings/sources': 'sources',
  '/settings/account': 'account',
  // Where the website's own way to sign in leads.
  '/sign-in': 'signIn',
};

export function placeFromHash(hash: string): Place {
  const path = hash.replace(/^#/, '');
  const known = STATIC[path];
  if (known) return { route: known };
  const [, section, first, second, third, extra] = path.split('/').map(decodeSegment);
  if (extra !== undefined || !first) return { route: 'home' };
  if (section === 'dictionary' && third === undefined) {
    if (second === undefined) return { route: 'word', wordId: first };
    if (second === 'edit') return { route: 'wordEdit', wordId: first };
  }
  if (section === 'collections') {
    if (second === undefined) return { route: 'collection', collectionId: first };
    // Record ids are UUIDs, so a word can never be called new.
    if (second === 'new' && third === undefined) return { route: 'wordNew', collectionId: first };
    if (third === undefined) return { route: 'word', collectionId: first, wordId: second };
    if (third === 'edit') return { route: 'wordEdit', collectionId: first, wordId: second };
  }
  return { route: 'home' };
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function hrefFor(route: Exclude<Route, 'word' | 'wordEdit' | 'wordNew' | 'collection'>): string {
  if (route === 'home') return '#/';
  if (route === 'signIn') return '#/sign-in';
  return route === 'sources' || route === 'account' ? `#/settings/${route}` : `#/${route}`;
}

/** A new word made from a list starts in that list and returns to it. */
export const hrefForNewWord = (collectionId?: string): string => (collectionId ? `#/collections/${encodeURIComponent(collectionId)}/new` : '#/dictionary/new');

export const hrefForCollection = (collectionId: string): string => `#/collections/${encodeURIComponent(collectionId)}`;

export const hrefForWord = (wordId: string, collectionId?: string): string =>
  collectionId ? `${hrefForCollection(collectionId)}/${encodeURIComponent(wordId)}` : `#/dictionary/${encodeURIComponent(wordId)}`;

export const hrefForWordEdit = (wordId: string, collectionId?: string): string => `${hrefForWord(wordId, collectionId)}/edit`;

export function usePlace(): Place {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    addEventListener('hashchange', onChange);
    // The address may have changed between the first render and now, with no listener yet to hear it.
    onChange();
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return useMemo(() => placeFromHash(hash), [hash]);
}
