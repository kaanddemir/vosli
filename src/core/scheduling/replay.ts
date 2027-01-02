import { applyGrade, createFsrsState, type FsrsState, type Grade } from './fsrs';

/** What replaying needs of a history entry. A practice answer says nothing about a schedule. */
export type ReviewEvent = { id: string; at: number } & ({ mode: 'scheduled'; grade: Grade; day: number } | { mode: 'practice' } | { mode: 'reset' });

/** The one order of a history on every device. Never the order of storage. */
export const inOrder = (a: Pick<ReviewEvent, 'at' | 'id'>, b: Pick<ReviewEvent, 'at' | 'id'>): number => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The schedule that one card's history leads to: its answers since it last started over. Null when there are none. */
export async function replay(events: readonly ReviewEvent[]): Promise<FsrsState | null> {
  const ordered = events.filter((event) => event.mode !== 'practice').sort(inOrder);
  let state: FsrsState | null = null;
  for (const event of ordered.slice(ordered.findLastIndex((entry) => entry.mode === 'reset') + 1)) {
    if (event.mode === 'scheduled') state = await applyGrade(state ?? (await createFsrsState(event.at)), event.grade, event.at, event.day);
  }
  return state;
}
