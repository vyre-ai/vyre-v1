// A one-time download link opens a person's secrets with no sign-in, so the answer kept for a repeat never holds one: events.db and its backups are not sealed (ticket 782).
// The first caller gets the whole answer. A repeat, or the person after a yes, asks vault.exports.link for a new one.

/** The same value with every download link left out, however deep it sits (a yes wraps the answer of the call it released). */
export function withoutDownloadLinks(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutDownloadLinks);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "pullUrl").map(([k, x]) => [k, withoutDownloadLinks(x)]));
}
