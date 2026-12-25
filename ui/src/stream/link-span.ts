/** Where the [[Name|id]] link that opens at `i` ends (just past its "]]"), or -1 when there is none. A link holds a bar of its own, so a table row must not be split inside it. It counts only when it closes before another one opens. */
export function linkEnd(text: string, i: number): number {
  if (!text.startsWith("[[", i)) return -1;
  const end = text.indexOf("]]", i + 2);
  const next = text.indexOf("[[", i + 2);
  return end === -1 || (next !== -1 && next < end) ? -1 : end + 2;
}
