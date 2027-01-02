const TAB = 9;
const NEWLINE = '\n';

/** Finds lines by their text before the tab. The file must be sorted by UTF-16 code unit. */
export class SortedLines {
  private readonly starts: Uint32Array;

  constructor(private readonly text: string) {
    let count = 0;
    for (let at = text.indexOf(NEWLINE); at !== -1; at = text.indexOf(NEWLINE, at + 1)) count++;
    const starts = new Uint32Array(count + 1);
    let line = 1;
    for (let at = text.indexOf(NEWLINE); at !== -1; at = text.indexOf(NEWLINE, at + 1)) starts[line++] = at + 1;
    this.starts = text.endsWith(NEWLINE) ? starts.subarray(0, count) : starts;
  }

  get size(): number {
    return this.starts.length;
  }

  private compare(start: number, key: string): number {
    const { text } = this;
    for (let i = 0; i < key.length; i++) {
      const code = text.charCodeAt(start + i);
      if (code === TAB) return -1;
      const diff = code - key.charCodeAt(i);
      if (diff !== 0) return diff;
    }
    return text.charCodeAt(start + key.length) === TAB ? 0 : 1;
  }

  /** The text after the tab, or null when the key is not there. */
  get(key: string): string | null {
    let low = 0;
    let high = this.starts.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const start = this.starts[middle]!;
      const order = this.compare(start, key);
      if (order === 0) {
        const value = start + key.length + 1;
        const end = this.text.indexOf(NEWLINE, value);
        return this.text.slice(value, end === -1 ? undefined : end);
      }
      if (order < 0) low = middle + 1;
      else high = middle - 1;
    }
    return null;
  }
}
