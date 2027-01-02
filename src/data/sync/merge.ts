import { newId } from '../../core/id';
import { isStorableWord } from '../../core/limits';
import { affectedTracks } from '../../core/scheduling/invalidation';
import { SCHEDULER_VERSION } from '../../core/scheduling/fsrs';
import { decideCard, type CardSide } from '../../core/sync/card';
import { same } from '../../core/sync/same';
import { mergeGoalHistory, mergeLists } from '../../core/sync/settings';
import { joinWord, mergeWord, toldApart } from '../../core/sync/word';
import { sameName } from '../collections';
import { DISMISSALS_KEY, GOAL_HISTORY_KEY } from '../settingKeys';
import type { Card, Collection, ReviewLog, Track, Word } from '../types';
import { HELD, heldKey, keyOf, noteKey, parseNoteKey, SYNC_TABLES, SYNCED_SETTINGS, type AnyRecord, type Held, type HeldCard, type HeldVersion, type HeldWord, type Note, type SyncRecords, type SyncTable } from './records';
import { Shelf, shelvesOf, type Shelves } from './shelf';
import type { Change, Deletion } from './transport';

/** Something the learner may want to know, by the name they gave it. */
export interface SyncNotice {
  kind:
    /** Both devices changed the same text and the later edit stands. */
    | 'text'
    /** Two words became the same one and were told apart by their meaning. */
    | 'told_apart'
    /** A word deleted elsewhere is kept until the learner decides. */
    | 'deleted'
    /** Two schedules could not be reconciled, or need a newer app. */
    | 'card'
    | 'scheduler'
    /** Both versions of a word no longer fit into one. */
    | 'too_large'
    /** The word changed on another device, and a skill starts over. */
    | 'restarted'
    /** A collection changed here was deleted elsewhere. */
    | 'collection_deleted';
  id: string;
  name: string;
}

export interface MergeReport {
  notices: SyncNotice[];
  joinedWords: number;
  joinedCollections: number;
}

export interface MergeInput {
  /** What the device holds: every word, collection, source and setting, and of the rest at least what the changes touch. */
  local: Shelves;
  notes: Map<string, Note>;
  held: Map<string, Held>;
  /** What was pulled, in order of its revisions. */
  changes: readonly Change[];
  /** No synchronization was ever complete, so nothing counts as removed and lists of one name are joined. */
  first: boolean;
  /** `changes` is all the cloud holds. A record it does not know, and that nobody deleted, was lost there and is sent again. */
  everything?: boolean;
  /** What this device sent without hearing whether it arrived. */
  sent?: ReadonlyMap<string, AnyRecord>;
}

const CHILDREN = ['cards', 'reviewLogs', 'collectionMembers', 'importRows'] as const;
const formsCard = (log: ReviewLog) => log.mode !== 'practice';

/** What the cloud holds now of what was pulled, and what was deleted on the way there. */
function readChanges(changes: readonly Change[]): { incoming: Shelves; deleted: Map<SyncTable, Set<string>> } {
  const incoming = shelvesOf({});
  const deleted = new Map<SyncTable, Set<string>>(SYNC_TABLES.map((table) => [table, new Set()]));
  for (const change of changes) {
    if (!('deleted' in change)) {
      incoming[change.table].put(keyOf(change.table, change.record as never), change.record as never);
      continue;
    }
    const { table, key }: Deletion = change;
    deleted.get(table)!.add(key);
    incoming[table].remove(key);
    // Pages were read one after another, so what hung on it may have come before it went.
    const link = ({ words: 'wordId', collections: 'collectionId', sources: 'sourceId' } as const)[table as 'words'];
    if (link) for (const child of CHILDREN) for (const [childKey] of incoming[child].of(link, key)) incoming[child].remove(childKey);
  }
  return { incoming, deleted };
}

/**
 * Brings what the cloud holds together with what this device has not sent, by the rules of docs/synchronization.md.
 * Works in memory alone and changes the shelves, notes and held copies it is given, so that all of it can be written in
 * one transaction. Nothing here knows a language by name.
 */
export async function mergeChanges({ local, notes, held, changes, first, everything = false, sent = new Map() }: MergeInput): Promise<MergeReport> {
  const { incoming, deleted } = readChanges(changes);
  const report: MergeReport = { notices: [], joinedWords: 0, joinedCollections: 0 };
  const before: Shelves = Object.fromEntries(SYNC_TABLES.map((table) => [table, new Shelf(local[table].entries() as never)])) as unknown as Shelves;
  const noteOf = <T extends SyncTable>(table: T, key: string) => notes.get(noteKey(table, key)) as (Note & { base: SyncRecords[T] | null }) | undefined;
  const setNote = (table: SyncTable, key: string, base: AnyRecord | null) => notes.set(noteKey(table, key), { key: noteKey(table, key), base });
  const dropNote = (table: SyncTable, key: string) => notes.delete(noteKey(table, key));
  const tell = (kind: SyncNotice['kind'], id: string, name: string) => {
    if (!report.notices.some((notice) => notice.kind === kind && notice.id === id)) report.notices.push({ kind, id, name });
  };

  /** What this device removed and has not said yet, by the word it hung on. */
  const removedOf = new Map<string, string[]>();
  for (const { key, base } of notes.values()) {
    const at = parseNoteKey(key);
    if (base && 'wordId' in base && !local[at.table].has(at.key)) removedOf.set(base.wordId, [...(removedOf.get(base.wordId) ?? []), key]);
  }
  // An answer that got lost on its way back: what was sent is what both have agreed on since.
  for (const [key, record] of sent) {
    const at = parseNoteKey(key);
    const note = notes.get(key);
    if (note && same(incoming[at.table].get(at.key), record)) note.base = record;
  }

  if (everything) {
    for (const table of SYNC_TABLES) for (const [key] of local[table].entries()) if (!incoming[table].has(key) && !deleted.get(table)!.has(key) && (table !== 'meta' || SYNCED_SETTINGS.has(key))) setNote(table, key, null);
  }
  /** What both sides last agreed on, for every record this device changed since. Null where they never did. */
  const agreed = new Map([...notes.values()].map(({ key, base }) => [key, base]));

  /** The cloud's history of one word, put together from what both agreed on and what came. */
  const cloudLogs = (wordId: string): ReviewLog[] => {
    const known = new Map<string, ReviewLog>();
    for (const [key, log] of deleted.get('words')!.has(wordId) ? [] : before.reviewLogs.of('wordId', wordId)) {
      const note = noteOf('reviewLogs', key);
      const last = note ? note.base : log;
      if (last && !deleted.get('reviewLogs')!.has(key)) known.set(key, last);
    }
    for (const [key, log] of incoming.reviewLogs.of('wordId', wordId)) known.set(key, log);
    return [...known.values()];
  };

  // Which cards have to be looked at, and what the two sides did to each. Read before anything changes.
  const dirty = new Set<string>();
  const cloudBefore = new Map<string, ReviewLog[]>();
  const noteDirty = (wordId: string, track: Track) => dirty.add(`${wordId}/${track}`);
  const wordsMet = new Set([...incoming.words.entries().map(([id]) => id), ...incoming.reviewLogs.entries().map(([, log]) => log.wordId), ...incoming.cards.entries().map(([, card]) => card.wordId)]);
  for (const key of deleted.get('cards')!) {
    dirty.add(key);
    wordsMet.add(key.split('/')[0]!);
  }
  for (const id of deleted.get('reviewLogs')!) {
    const log = before.reviewLogs.get(id);
    if (!log || !formsCard(log)) continue;
    noteDirty(log.wordId, log.track);
    wordsMet.add(log.wordId);
  }
  for (const wordId of wordsMet) {
    cloudBefore.set(wordId, cloudLogs(wordId));
    for (const shelf of [incoming.cards, incoming.reviewLogs]) for (const [, record] of shelf.of('wordId', wordId)) if (!('mode' in record) || formsCard(record)) noteDirty(wordId, record.track);
    if (incoming.words.has(wordId)) for (const [, record] of [...before.cards.of('wordId', wordId), ...before.reviewLogs.of('wordId', wordId)]) noteDirty(wordId, record.track);
  }

  /* Deletions */

  const removeWord = (id: string) => {
    for (const table of CHILDREN) {
      for (const [key] of local[table].of('wordId', id)) {
        local[table].remove(key);
        dropNote(table, key);
      }
    }
    for (const key of removedOf.get(id) ?? []) notes.delete(key);
    for (const key of [...held.keys()]) if (key.startsWith(heldKey('cards', `${id}/`))) held.delete(key);
    local.words.remove(id);
    dropNote('words', id);
  };

  const holdWord = (copy: Omit<HeldWord, 'key' | 'why'>) => {
    const key = heldKey('words', copy.word.id);
    held.set(key, { key, why: 'deleted', ...copy });
    tell('deleted', copy.word.id, copy.word.term);
  };

  /** The cloud let go of all that hung on this record. What the device added since is an addition again. */
  const keepOnlyUnsent = (link: 'wordId' | 'collectionId' | 'sourceId', id: string) => {
    for (const table of CHILDREN) {
      for (const [key] of local[table].of(link, id)) {
        if (noteOf(table, key)) setNote(table, key, null);
        else local[table].remove(key);
      }
    }
  };

  for (const id of deleted.get('words')!) {
    const word = local.words.get(id);
    const note = noteOf('words', id);
    if (incoming.words.has(id)) {
      keepOnlyUnsent('wordId', id);
      for (const key of removedOf.get(id) ?? []) notes.delete(key);
      continue;
    }
    if (!word) {
      removeWord(id);
      continue;
    }
    if (note && note.base === null) {
      // Added on this device after the deletion, or never known to be there.
      for (const table of CHILDREN) for (const [key] of local[table].of('wordId', id)) setNote(table, key, null);
      continue;
    }
    const worked = note !== undefined || (['cards', 'reviewLogs'] as const).some((table) => local[table].of('wordId', id).some(([key]) => noteOf(table, key)));
    if (worked) {
      const of = <T extends (typeof CHILDREN)[number]>(table: T) => (local[table] as Shelf<SyncRecords[T]>).of('wordId', id).map(([, record]) => record);
      holdWord({ word, cards: of('cards'), reviewLogs: of('reviewLogs'), members: of('collectionMembers'), importRows: of('importRows') });
    }
    removeWord(id);
  }

  for (const id of deleted.get('collections')!) {
    if (incoming.collections.has(id)) {
      keepOnlyUnsent('collectionId', id);
      continue;
    }
    const collection = local.collections.get(id);
    const note = noteOf('collections', id);
    const members = local.collectionMembers.of('collectionId', id);
    if (collection && note?.base === null) {
      for (const [key] of members) setNote('collectionMembers', key, null);
      continue;
    }
    if (collection && (note || members.some(([key]) => noteOf('collectionMembers', key)))) tell('collection_deleted', id, collection.name);
    for (const [key] of members) {
      local.collectionMembers.remove(key);
      dropNote('collectionMembers', key);
    }
    local.collections.remove(id);
    dropNote('collections', id);
  }

  for (const id of deleted.get('sources')!) {
    keepOnlyUnsent('sourceId', id);
    if (incoming.sources.has(id) || !local.sources.has(id)) {
      if (!local.sources.has(id)) dropNote('sources', id);
      continue;
    }
    // Something of this device that was never sent still comes from it, so it is needed again. Without this, what
    // points at it would point at nothing, and could never be sent.
    if (noteOf('sources', id)?.base === null || local.importRows.of('sourceId', id).length || local.collections.of('sourceId', id).length) {
      setNote('sources', id, null);
      for (const [key] of local.collections.of('sourceId', id)) if (!noteOf('collections', key)) setNote('collections', key, null);
    } else {
      local.sources.remove(id);
      dropNote('sources', id);
    }
  }

  for (const table of ['collectionMembers', 'importRows', 'reviewLogs', 'meta'] as const) {
    for (const key of deleted.get(table)!) {
      if (incoming[table].has(key)) continue;
      const note = noteOf(table, key);
      if (note && local[table].has(key) && (table !== 'reviewLogs' || note.base === null)) {
        setNote(table, key, null);
        continue;
      }
      local[table].remove(key);
      dropNote(table, key);
    }
  }

  /* Records that say the same thing under two ids */

  const moveLinks = (link: 'wordId' | 'collectionId' | 'sourceId', from: string, to: string) => {
    for (const table of ['collections', ...CHILDREN] as const) {
      const shelf = local[table] as Shelf<AnyRecord>;
      for (const [key, record] of shelf.of(link, from)) {
        const moved = { ...record, [link]: to } as AnyRecord;
        const movedKey = keyOf(table, moved as never);
        shelf.remove(key);
        dropNote(table, key);
        if (shelf.has(movedKey)) continue;
        shelf.put(movedKey, moved);
        setNote(table, movedKey, null);
      }
    }
  };

  for (const [id, source] of incoming.sources.entries()) {
    const note = noteOf('sources', id);
    if (note && !local.sources.has(id)) {
      note.base = source;
      continue;
    }
    const own = local.sources.entries().find(([key, candidate]) => key !== id && candidate.language === source.language && candidate.fileHash === source.fileHash);
    if (own) {
      local.sources.remove(own[0]);
      dropNote('sources', own[0]);
    }
    local.sources.put(id, source);
    dropNote('sources', id);
    if (own) moveLinks('sourceId', own[0], id);
  }

  /* Words */

  /** The text each side's answers were given to, where the two may differ. */
  const texts = new Map<string, { mine: Word; theirs: Word }>();
  const theirWords = new Map(incoming.words.entries());
  for (const copy of [...held.values()]) if (copy.why === 'too_large') theirWords.set(copy.word.id, theirWords.get(copy.word.id) ?? copy.word);

  for (const [id, theirs] of theirWords) {
    const mine = local.words.get(id);
    const note = noteOf('words', id);
    if (!mine) {
      held.delete(heldKey('words', id));
      if (!note) {
        local.words.put(id, theirs);
        continue;
      }
      // Deleted here. What was done to it elsewhere since is kept for the learner to see.
      if (note.base && !same(note.base, theirs)) holdRemoved(id, theirs);
      note.base = theirs;
      continue;
    }
    const merged = note ? mergeWord(note.base, mine, theirs) : { word: theirs, gaveWay: false };
    if (!isStorableWord(merged.word)) {
      const key = heldKey('words', id);
      if (!held.has(key)) tell('too_large', id, mine.term);
      held.set(key, { key, why: 'too_large', word: theirs } satisfies HeldVersion);
      continue;
    }
    held.delete(heldKey('words', id));
    if (merged.gaveWay) tell('text', id, merged.word.term);
    texts.set(id, { mine, theirs });
    for (const [, record] of [...before.cards.of('wordId', id), ...before.reviewLogs.of('wordId', id)]) noteDirty(id, record.track);
    if (!cloudBefore.has(id)) cloudBefore.set(id, cloudLogs(id));
    local.words.put(id, merged.word);
    if (same(merged.word, theirs)) dropNote('words', id);
    else setNote('words', id, theirs);
  }

  /** A word deleted here but worked on elsewhere, as the cloud holds it now. */
  function holdRemoved(id: string, word: Word): void {
    if (held.get(heldKey('words', id))?.why === 'deleted') held.delete(heldKey('words', id));
    const records = <T extends (typeof CHILDREN)[number]>(table: T): SyncRecords[T][] => {
      const found = new Map<string, SyncRecords[T]>();
      for (const key of removedOf.get(id) ?? []) {
        const at = parseNoteKey(key);
        const base = notes.get(key)?.base;
        if (base && at.table === table && !deleted.get(table)!.has(at.key)) found.set(at.key, base as SyncRecords[T]);
      }
      for (const [key, record] of (incoming[table] as Shelf<SyncRecords[T]>).of('wordId', id)) found.set(key, record);
      return [...found.values()];
    };
    holdWord({ word, cards: records('cards'), reviewLogs: records('reviewLogs'), members: records('collectionMembers'), importRows: records('importRows') });
  }
  for (const wordId of wordsMet) {
    const note = noteOf('words', wordId);
    if (!note?.base || local.words.has(wordId) || incoming.words.has(wordId)) continue;
    const studied = incoming.reviewLogs.of('wordId', wordId).some(([key, log]) => !same(noteOf('reviewLogs', key)?.base, log)) || incoming.cards.of('wordId', wordId).some(([key, card]) => !same(noteOf('cards', key)?.base, card));
    if (studied) holdRemoved(wordId, note.base);
  }

  /** Cards of a word that became one with another, to be decided once both are in place. */
  const joins: { key: string; wordId: string; track: Track; card: Card | null; history: ReviewLog[] }[] = [];
  const holders = new Map<string, string>();
  const identityOf = (word: Word) => `${word.language}|${word.identityKey}`;
  const clashing = [...local.words.entries()].filter(([id, word]) => {
    const holder = holders.get(identityOf(word));
    if (holder === undefined) holders.set(identityOf(word), id);
    return holder !== undefined;
  });
  for (const [id] of clashing) {
    const other = holders.get(identityOf(local.words.get(id)!))!;
    const isNew = (key: string) => noteOf('words', key)?.base === null;
    // The one the cloud knows keeps its id. Of two it knows, the one this device changed is told apart.
    const ownId = isNew(id) ? id : isNew(other) ? other : noteOf('words', id) ? id : other;
    const keptId = ownId === id ? other : id;
    const [own, kept] = [local.words.get(ownId)!, local.words.get(keptId)!];
    const joined = isNew(ownId) ? joinWord(own, kept) : null;
    holders.set(identityOf(kept), keptId);
    if (!joined || !isStorableWord(joined)) {
      const apart = toldApart(own, (key) => holders.has(`${own.language}|${key}`));
      if (!noteOf('words', ownId)) setNote('words', ownId, own);
      local.words.put(ownId, apart);
      holders.set(identityOf(apart), ownId);
      tell('told_apart', ownId, apart.term);
      continue;
    }
    report.joinedWords++;
    for (const track of new Set([...local.cards.of('wordId', ownId), ...local.reviewLogs.of('wordId', ownId)].map(([, record]) => record.track))) {
      const history = local.reviewLogs.of('wordId', ownId).map(([, log]) => log).filter((log) => log.track === track);
      const card = local.cards.get(`${ownId}/${track}`);
      joins.push({ key: `${keptId}/${track}`, wordId: keptId, track, card: card ? { ...card, wordId: keptId } : null, history: history.map((log) => ({ ...log, wordId: keptId })) });
    }
    for (const [key] of local.cards.of('wordId', ownId)) {
      local.cards.remove(key);
      dropNote('cards', key);
    }
    local.words.remove(ownId);
    dropNote('words', ownId);
    moveLinks('wordId', ownId, keptId);
    if (!same(joined, kept)) {
      if (!noteOf('words', keptId)) setNote('words', keptId, kept);
      local.words.put(keptId, joined);
    }
  }

  /* Collections and what is in them */

  for (const [id, theirs] of incoming.collections.entries()) {
    const note = noteOf('collections', id);
    const mine = local.collections.get(id);
    if (note && !mine) {
      note.base = theirs;
      continue;
    }
    const isTwin = ([key, own]: [string, Collection]) =>
      key !== id && noteOf('collections', key)?.base === null && own.language === theirs.language && own.kind === theirs.kind && (own.kind === 'pdf' ? own.sourceId === theirs.sourceId : first && sameName(own.name, theirs.name));
    const twin = mine ? undefined : local.collections.entries().find(isTwin);
    if (twin) {
      report.joinedCollections++;
      local.collections.remove(twin[0]);
      dropNote('collections', twin[0]);
    }
    const base = note?.base;
    // Neither says when it was changed, so what this device has not sent yet stands.
    const merged: Collection = note && mine ? { ...theirs, name: base && base.name === mine.name ? theirs.name : mine.name, position: base && base.position === mine.position ? theirs.position : mine.position } : theirs;
    local.collections.put(id, merged);
    if (same(merged, theirs)) dropNote('collections', id);
    else setNote('collections', id, theirs);
    if (twin) moveLinks('collectionId', twin[0], id);
  }

  for (const table of ['collectionMembers', 'importRows', 'reviewLogs'] as const) {
    const shelf = local[table] as Shelf<AnyRecord>;
    for (const [key, record] of incoming[table].entries()) {
      const note = noteOf(table, key);
      if (note && !shelf.has(key)) {
        note.base = record;
        continue;
      }
      // Only this device changed it, and hears its own earlier version back.
      if (note && same(note.base, record)) continue;
      // Its word or collection was deleted here, which the cloud has yet to hear.
      if (!local.words.has(record.wordId) || ('collectionId' in record && !local.collections.has(record.collectionId))) {
        if (noteOf('words', record.wordId) || ('collectionId' in record && noteOf('collections', record.collectionId))) continue;
      }
      // The same answer, for a word that became another one there. This device's word keeps it beside that.
      const mine = shelf.get(key);
      if (note && mine && 'mode' in mine && mine.wordId !== record.wordId) {
        const copy = { ...mine, id: newId() };
        shelf.put(copy.id, copy);
        setNote(table, copy.id, null);
      }
      shelf.put(key, record);
      dropNote(table, key);
    }
  }

  /* Cards */

  const setCard = (key: string, card: Card | null, theirs: Card | null) => {
    if (card) local.cards.put(key, card);
    else local.cards.remove(key);
    if (same(card, theirs)) dropNote('cards', key);
    else setNote('cards', key, theirs);
  };
  const logsOf = (shelf: Shelf<ReviewLog>, wordId: string, track: Track) => shelf.of('wordId', wordId).map(([, log]) => log).filter((log) => log.track === track && formsCard(log));
  const hold = (key: string, wordId: string, why: HeldCard['why'], card: Card | null) => {
    held.set(heldKey('cards', key), { key: heldKey('cards', key), why, card });
    tell(why, wordId, local.words.get(wordId)!.term);
  };
  const startOver = (wordId: string, track: Track, after: number) => {
    const reset: ReviewLog = { id: newId(), mode: 'reset', wordId, track, at: after + 1 };
    local.reviewLogs.put(reset.id, reset);
    setNote('reviewLogs', reset.id, null);
    tell('restarted', wordId, local.words.get(wordId)!.term);
  };

  // A schedule an earlier version could not work out is tried again, as this one may know how.
  for (const copy of held.values()) if (copy.why === 'scheduler' && copy.card?.schedulerVersion === SCHEDULER_VERSION) dirty.add(copy.key.slice(`${HELD}cards/`.length));

  for (const key of dirty) {
    const [wordId, track] = key.split('/') as [string, Track];
    if (!local.words.has(wordId)) {
      const note = noteOf('cards', key);
      if (note && incoming.cards.has(key)) note.base = incoming.cards.get(key)!;
      continue;
    }
    const note = noteOf('cards', key);
    const waiting = held.get(heldKey('cards', key)) as HeldCard | undefined;
    const base = note ? note.base : (before.cards.get(key) ?? null);
    const gone = deleted.get('cards')!.has(key) || deleted.get('words')!.has(wordId);
    const theirCard = incoming.cards.get(key) ?? (gone ? null : waiting ? waiting.card : base);
    const myCard = local.cards.get(key) ?? null;
    const [myLogs, theirLogs] = [logsOf(before.reviewLogs, wordId, track), (cloudBefore.get(wordId) ?? cloudLogs(wordId)).filter((log) => log.track === track && formsCard(log))];
    const theirIds = new Map(theirLogs.map((log) => [log.id, log]));
    const lastText = agreed.get(noteKey('words', wordId)) as Word | null | undefined;
    const text = texts.get(wordId) ?? (lastText && before.words.has(wordId) ? { mine: before.words.get(wordId)!, theirs: lastText } : undefined);
    const now = local.words.get(wordId)!;
    const isOutdated = (then: Word | undefined) => then !== undefined && affectedTracks(then, now).includes(track);
    const mine: CardSide<Card> = {
      card: myCard,
      history: myLogs,
      changed: (note !== undefined && !same(note.base, myCard)) || myLogs.some((log) => agreed.has(noteKey('reviewLogs', log.id)) && !same(theirIds.get(log.id), log)),
      outdated: isOutdated(text?.mine),
    };
    const theirs: CardSide<Card> = {
      card: theirCard,
      history: theirLogs,
      changed: waiting !== undefined || gone || (incoming.cards.has(key) && !same(incoming.cards.get(key), base)) || theirLogs.some((log) => incoming.reviewLogs.has(log.id) && !same(before.reviewLogs.get(log.id), log)),
      outdated: isOutdated(text?.theirs),
    };
    if (waiting && waiting.why === 'card' && !mine.outdated && !theirs.outdated) {
      // The learner has not chosen yet. What they choose from follows what the account does.
      held.set(waiting.key, { ...waiting, card: theirCard });
      setNote('cards', key, theirCard);
      continue;
    }
    held.delete(heldKey('cards', key));
    const history = logsOf(local.reviewLogs, wordId, track);
    const decision = await decideCard({ base, mine, theirs, history });
    if (decision.kind === 'held') {
      setNote('cards', key, theirCard);
      hold(key, wordId, decision.why, theirCard);
      continue;
    }
    if (decision.kind === 'restart') startOver(wordId, track, decision.after);
    setCard(key, decision.card, theirCard);
  }

  for (const { key, wordId, track, card, history } of joins) {
    const there = local.cards.get(key) ?? null;
    const known = logsOf(local.reviewLogs, wordId, track);
    const own = new Set(history.map((log) => log.id));
    // The cloud's version of this card, if the pull or an earlier one brought it.
    const note = noteOf('cards', key);
    const theirCard = note ? note.base : there;
    const decision = await decideCard({
      base: null,
      mine: { card, history: history.filter(formsCard), changed: card !== null, outdated: false },
      theirs: { card: there, history: known.filter((log) => !own.has(log.id)), changed: there !== null, outdated: false },
      history: known,
      joined: true,
    });
    if (decision.kind === 'held') {
      // This device's own schedule goes on, and the account's waits beside it.
      setCard(key, card, theirCard);
      setNote('cards', key, theirCard);
      hold(key, wordId, decision.why, there);
    } else if (decision.kind === 'card') setCard(key, decision.card, theirCard);
  }

  /* Settings */

  for (const [key, theirs] of incoming.meta.entries()) {
    const mine = local.meta.get(key);
    const note = noteOf('meta', key);
    let value = theirs.value;
    if (note && mine) {
      if (key === GOAL_HISTORY_KEY) value = mergeGoalHistory(mine.value, theirs.value);
      else if (key === DISMISSALS_KEY) value = mergeLists(mine.value, theirs.value);
      else value = mine.value;
    }
    const merged = { key, value };
    local.meta.put(key, merged);
    if (same(merged, theirs)) dropNote('meta', key);
    else setNote('meta', key, theirs);
  }

  return report;
}
