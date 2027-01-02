/** Whether two records say the same, whatever the order of their fields. A field left out and an undefined one are one; null is neither. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((item, at) => same(item, (b as unknown[])[at]));
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).every((key) => same(x[key], y[key])) && Object.keys(y).every((key) => x[key] !== undefined || y[key] === undefined);
}
