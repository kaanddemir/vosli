/* The fox drawn here is not covered by the software license, all rights reserved. See License in README.md. */
import type { LearningLanguage } from '../../core/languages/capabilities';
import { useLearningLanguage } from '../workspace';
import { type Face, FoxHead, INK } from './FoxMascot';

/** The two letters printed in the open book: ones only the learning language has, or, for English, its first and last. Words of any language get plain lines. */
const BOOK_LETTERS: Record<LearningLanguage, [string, string] | null> = { de: ['ä', 'ß'], en: ['A', 'Z'], other: null };

/** What the screen is about, and so what the fox holds: words, collections, favorites, a search without results, a study mode without words, a review with nothing due, a box that stays shut, one just renewed. */
export type EmptyScene = 'words' | 'collections' | 'favorites' | 'search' | 'practice' | 'rested' | 'locked' | 'renewed';

/** Vosli is glad of a favorite, looks closely for a word, and sleeps when the work is done. */
const FACES: Record<EmptyScene, Face> = { words: 'wink', collections: 'wink', favorites: 'happy', search: 'open', practice: 'open', rested: 'asleep', locked: 'open', renewed: 'wink' };

/** Half the distance between the paws, and the edge they rest on. */
const PAWS: Record<EmptyScene, { reach: number; y: number }> = {
  words: { reach: 44, y: 85 },
  collections: { reach: 48, y: 90 },
  favorites: { reach: 27, y: 106 },
  search: { reach: 48, y: 90 },
  practice: { reach: 46, y: 90 },
  rested: { reach: 44, y: 98 },
  locked: { reach: 48, y: 90 },
  renewed: { reach: 48, y: 90 },
};

function Words() {
  const letters = BOOK_LETTERS[useLearningLanguage()];
  return (
    <>
      <path class="empty-fox-cover" d="M30 92a4 4 0 0 1 4-4h152a4 4 0 0 1 4 4v36a4 4 0 0 1-4 4h-68c-4 0-4 2-8 2s-4-2-8-2H34a4 4 0 0 1-4-4z" />
      <path class="empty-fox-paper" d="M110 92C94 82 64 81 37 86v40c27-5 57-4 73 5 16-9 46-10 73-5V86c-27-5-57-4-73 6z" />
      <path class="empty-fox-fold" d="M110 92v39" />
      {letters ? (
        <>
          <text class="empty-fox-letter" x="74" y="116">{letters[0]}</text>
          <text class="empty-fox-letter" x="146" y="116">{letters[1]}</text>
        </>
      ) : (
        <path class="empty-fox-line" d="M52 100c14-2 28-1 42 4M52 112c14-2 28-1 42 4M168 100c-14-2-28-1-42 4M168 112c-14-2-28-1-42 4" />
      )}
    </>
  );
}

/** A box, or a sheet of results: the same shape, so the two screens match. */
const FRONT = 'M40 90h140a6 6 0 0 1 6 6v30a7 7 0 0 1-7 7H41a7 7 0 0 1-7-7V96a6 6 0 0 1 6-6z';

/**
 * Vosli behind the thing the screen is about, paws on its edge. Every scene shares one head, one ground and one axis,
 * so moving between screens the fox stays put. Decorative, and drawn only from tokens so it follows the theme.
 */
export function EmptyFox({ scene }: { scene: EmptyScene }) {
  const paws = PAWS[scene];
  return (
    <svg class="empty-fox" viewBox="0 0 220 140" aria-hidden="true" data-scene={scene}>
      <ellipse class="empty-fox-ground" cx="110" cy="133" rx={scene === 'favorites' ? 48 : 84} ry="4" />
      {scene === 'collections' && (
        <>
          <rect class="empty-fox-gold" x="44" y="50" width="40" height="60" rx="5" transform="rotate(-10 64 110)" />
          <rect class="empty-fox-cream" x="136" y="50" width="40" height="60" rx="5" transform="rotate(10 156 110)" />
        </>
      )}
      {scene === 'practice' && <rect class="empty-fox-gold" x="52" y="83" width="116" height="24" rx="6" />}
      <svg x="60" y={scene === 'rested' ? 14 : 6} width="100" height="100" viewBox="0 0 512 512"><FoxHead face={FACES[scene]} /></svg>
      {scene === 'words' && <Words />}
      {scene === 'collections' && (
        <>
          <path class="empty-fox-paper" d={FRONT} />
          <rect class="empty-fox-tag" x="91" y="104" width="38" height="14" rx="4" />
        </>
      )}
      {scene === 'favorites' && <path class="empty-fox-heart" d="M110 133C74 110 80 82 96 82c7 0 12 4 14 10 2-6 7-10 14-10 16 0 22 28-14 51z" />}
      {scene === 'search' && (
        <>
          <path class="empty-fox-paper" d={FRONT} />
          <path class="empty-fox-line" d="M50 105h52M50 118h34" />
          {/* The glass is over the right eye, which it makes larger. */}
          <path class="empty-fox-handle" d="M140.6 66l17 24" />
          <circle class="empty-fox-glass" cx="126" cy="47.8" r="20" />
          <circle cx="126" cy="47.8" r="9" fill={INK} />
          <circle cx="129.4" cy="44.4" r="2.5" fill="#FFFFFF" />
        </>
      )}
      {scene === 'practice' && (
        <>
          <rect class="empty-fox-paper" x="42" y="90" width="136" height="43" rx="6" />
          <path class="empty-fox-plus" d="M110 104v17M101.5 112.500h17" />
        </>
      )}
      {(scene === 'locked' || scene === 'renewed') && <path class="empty-fox-paper" d={FRONT} />}
      {scene === 'locked' && (
        <>
          <circle class="empty-fox-tag" cx="110" cy="112" r="13" />
          <path class="empty-fox-plus" d="M110 109v8" />
          <circle cx="110" cy="107.500" r="3.5" fill="var(--accent)" />
        </>
      )}
      {scene === 'renewed' && <path class="empty-fox-arrow" d="M119.500 106a11 11 0 1 0 1.500 6M121 99v7.500h-7.500" />}
      {scene === 'rested' && (
        <>
          <rect class="empty-fox-gold" x="38" y="98" width="144" height="17" rx="4" />
          <path class="empty-fox-pages" d="M44 102.500h138v8H44z" />
          <rect class="empty-fox-cover" x="30" y="115" width="152" height="18" rx="4" />
          <path class="empty-fox-pages" d="M30 119.500h146v9H30z" />
        </>
      )}
      {[-paws.reach, paws.reach].map((x) => <rect key={x} class="empty-fox-paw" x={101 + x} y={paws.y - 6} width="18" height="13" rx="6.5" />)}
    </svg>
  );
}
