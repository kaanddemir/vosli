#!/usr/bin/env node
/**
 * Builds the English dictionary the app reads from the English Speller Database (ESDB, formerly SCOWL). Never
 * goes online. The database is a pinned checkout, so the same input always gives the same file:
 *
 *   git clone https://github.com/en-wl/wordlist esdb && git -C esdb checkout <ESDB_COMMIT below>
 *   make -C esdb scowl.db
 *   node scripts/build-english-dictionary.mjs esdb public
 *
 * Writes dictionary/en/words.txt under the given public folder, in the format of src/core/languages/en/dictionary.ts.
 * After moving the pin, update the version in public/dictionary/en/LICENSE.txt, compare its notices with the
 * database's Copyright file, and rebuild.
 *
 * Only words up to size 80 are read, and nothing marked Australian: larger sizes and Australian English come
 * under further licenses.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const ESDB_COMMIT = '92f7c7b7943e0f51d29a267cb5f402d5ed78f28b';
const MAX_SIZE = 80;
/** Words up to this size are common enough to be offered as what a learner meant. */
const COMMON_SIZE = 50;
/** ESDB's own mark for a spelling that is simply wrong. */
const INVALID = 9;
/** Main and equal spellings. Anything above is a lesser variant within its own country. */
const MAIN = 1;

const [checkout, target] = process.argv.slice(2);
if (!checkout || !target) throw new Error('Usage: build-english-dictionary.mjs <esdb checkout> <public folder>');
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
if (git('rev-parse', 'HEAD') !== ESDB_COMMIT) throw new Error(`The checkout is not at ${ESDB_COMMIT}.`);
if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('The checkout has local changes.');

const db = new DatabaseSync(join(checkout, 'scowl.db'), { readOnly: true });

/** Every spelling with its smallest size. Possessives are left out: the app takes 's off itself. */
const rows = db
  .prepare(
    `select w.word, l.word as lemma, w.pos, min(s.size) as size, min(s.variant_level) as level,
            max(s.usage_note like 'offensive%' or s.usage_note like 'vulgar%') as rude, min(s.pos_category in ('nonword', 'wordpart', 'special')) as part
     from words w
     join scowl_v0 s on s.word = w.word and s.pos = w.pos
     join words l on l.word_id = w.lemma_id
     where s.size <= ? and s.region <> 'AU' and s.spelling <> 'D' and s.variant_level < ? and s.base_pos <> 'x' and w.pos not in ('np', 'nsp', 'nssp')
     group by w.word, l.word, w.pos`,
  )
  .all(MAX_SIZE, INVALID);

const words = new Map();
for (const row of rows) {
  const entry = words.get(row.word) ?? { common: false, rude: false, own: false, lemmas: new Map(), variants: new Set() };
  if (row.size <= COMMON_SIZE && row.level <= MAIN && !row.part) entry.common = true;
  if (row.rude) entry.rude = true;
  if (row.lemma === row.word) entry.own = true;
  else entry.lemmas.set(row.lemma, Math.min(row.size, entry.lemmas.get(row.lemma) ?? Infinity));
  words.set(row.word, entry);
}

/* ---------- American and British pairs ---------- */

const meanings = db
  .prepare(
    `select distinct w.group_id as sense, w.pos, w.word, i.spelling, i.variant_level as level, g.defn_note as note
     from words w join words_w_variant_info i using (word_id) join groups g using (group_id)
     where w.pos not in ('np', 'nsp', 'nssp')`,
  )
  .all()
  .filter((row) => words.has(row.word));

const bySlot = new Map();
const slotsOf = new Map();
for (const row of meanings) {
  const slot = `${row.sense}|${row.pos}`;
  if (!bySlot.has(slot)) bySlot.set(slot, { sense: row.sense, note: row.note, us: new Set(), uk: new Set() });
  if (!slotsOf.has(row.word)) slotsOf.set(row.word, new Set());
  slotsOf.get(row.word).add(slot);
  if (row.level > MAIN) continue;
  if (row.spelling === 'A') bySlot.get(slot).us.add(row.word);
  if (row.spelling === 'B' || row.spelling === 'Z') bySlot.get(slot).uk.add(row.word);
}

const pairs = new Map();
for (const [slot, { us, uk }] of bySlot) {
  for (const a of us) {
    for (const b of uk) {
      // Two spellings both used in both countries are not a difference between them.
      if (a === b || (us.has(b) && uk.has(a))) continue;
      for (const [from, to] of [[a, b], [b, a]]) {
        const key = `${from}\t${to}`;
        pairs.set(key, [...(pairs.get(key) ?? []), slot]);
      }
    }
  }
}

/**
 * Whether the other spelling stands for the word as a whole. A cheque is a check, but a check need not be a
 * cheque: the pair belongs to one sense of check that ESDB lists apart. So storey accepts story, and story does
 * not accept storey. License and licence share one word, noun and verb, so either stands for the other. Another
 * form of the same verb does not: got is also the past tense, where gotten is wrong.
 */
function standsFor(from, slots) {
  const others = [...slotsOf.get(from)].filter((slot) => !slots.includes(slot)).map((slot) => bySlot.get(slot));
  const real = others.filter((other) => other.note !== 'code word');
  if (real.length === 0) return true;
  const senses = new Set(slots.map((slot) => bySlot.get(slot).sense));
  if (real.some((other) => senses.has(other.sense))) return false;
  return slots.some((slot) => bySlot.get(slot).note === '');
}
for (const [key, slots] of pairs) {
  const [from, to] = key.split('\t');
  if (standsFor(from, slots)) words.get(from).variants.add(to);
}

/* ---------- Output ---------- */

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const stats = { words: 0, common: 0, inflected: 0, withVariants: 0 };
const lines = [...words].sort(([a], [b]) => byCodeUnit(a, b)).map(([word, entry]) => {
  stats.words++;
  const common = entry.common && !entry.rude;
  if (common) stats.common++;
  const lemma = entry.own ? '' : [...entry.lemmas].filter(([lemma]) => words.has(lemma)).sort((a, b) => a[1] - b[1] || byCodeUnit(a[0], b[0]))[0]?.[0] ?? '';
  if (lemma) stats.inflected++;
  if (entry.variants.size) stats.withVariants++;
  const fields = [word, common ? 'c' : '', lemma, [...entry.variants].sort(byCodeUnit).join('|')];
  // Empty fields at the end are left off, but the first tab always stays: lookups end a word there.
  while (fields.length > 2 && fields.at(-1) === '') fields.pop();
  return fields.join('\t');
});
const output = join(target, 'dictionary', 'en');
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'words.txt'), `${lines.join('\n')}\n`);
console.log(JSON.stringify(stats));
