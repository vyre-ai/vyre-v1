// Text from data reaches the screen as text, never as HTML (surface rule 6).
// The prototype builds its screens as strings, so every string that arrives from outside is cleaned once where it enters (cleanDeep: its marks become a private marker and a code),
// and E() escapes whatever is put in a string, then turns the markers back into the entities they stand for. A marker is the private-use character U+E000 followed by a code and a semicolon.
// Text that is already text is escaped once, whatever it looks like: a name written "&lt;b&gt;" shows as typed, and no marker in outside text can make anything but one of six entities.

const MARK = String.fromCharCode(0xe000);
const MARKED = new RegExp(`${MARK}(amp|lt|gt|quot|#39|#96);`, "g");
const MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
const CODE: Record<string, string> = { "&": "amp;", "<": "lt;", ">": "gt;", '"': "quot;", "'": "#39;", "`": "#96;" };

/** Escape for use in an HTML string, in text or in a quoted attribute. */
export function esc(text: unknown): string {
  return String(text ?? "")
    .replace(/[&<>"'`]/g, (c) => MAP[c]!)
    .replace(MARKED, "&$1;");
}

const clean = (s: string): string => s.replaceAll(MARK, "").replace(/[&<>"'`]/g, (c) => MARK + CODE[c]!);

/** Every string in a value from outside, its keys too, cleaned once. Objects and arrays are copied, never changed. */
export function cleanDeep<T>(v: T): T {
  if (typeof v === "string") return clean(v) as T;
  if (Array.isArray(v)) return v.map(cleanDeep) as T;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[clean(k)] = cleanDeep(x);
    return o as T;
  }
  return v;
}
