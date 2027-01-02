import { replay as replayInOrder } from '../../src/core/scheduling/replay';
import type { FsrsState } from '../../src/core/scheduling/fsrs';
import type { ReviewLog } from '../../src/data/types';

/** What synchronization will do with one card: the history of every device put together, each entry once, however often it arrives. */
export const replay = (logs: readonly ReviewLog[]): Promise<FsrsState | null> => replayInOrder([...new Map(logs.map((log) => [log.id, log])).values()]);
