/** A valid record id that always stands for the same name, and sorts as the names do. */
export function uuid(name: string): string {
  if (name.length > 16) throw new Error(`Too long for an id: ${name}`);
  const hex = Array.from(name, (letter) => letter.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(32, '0');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
