/** `text` with `like`'s wildcards (`%`, `_`, `\\`) escaped, so they match themselves. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** An `ilike` pattern for `text` anywhere in a column, its wildcards (`%`, `_`, `\\`) taken literally. */
export function containsPattern(text: string): string {
  return `%${escapeLike(text)}%`;
}
