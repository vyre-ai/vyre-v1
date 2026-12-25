// Words cut and sent whole. Half of an emoji is not a letter: a reader that takes only real text, the phone among them, then refuses the whole answer it stands in, so one of them would hide a full list.

/** At most `max` places, the "…" included, and never through the middle of an emoji. */
export function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 2);
  return `${s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 2 : max - 1)}…`;
}

/** The value as JSON every reader can open. Half an emoji somebody typed, or something else cut, is sent as the sign for "not readable". */
export function wholeJson(value: unknown): string {
  const text = JSON.stringify(value);
  // JSON.stringify writes only the halves as \ud8.. or \udc..; a backslash somebody typed is written as two and is stepped over as a pair
  return text?.includes("\\ud")
    ? text.replace(/\\(?:ud[89a-f][0-9a-f]{2}|[^])/g, (m) => (m.length === 6 ? "\\ufffd" : m))
    : text;
}
