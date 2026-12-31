// Which of these things came from outside (kernel law 6). One reading of the labels, for the server (host/src/seams/text-source.ts) and for the modules that ask it (gate.text.outside).
interface Reads {
  all(sql: string, ...args: unknown[]): unknown[];
}
/** Always a stranger's words, labelled or not, by the kind of thing: a mail, a customer's chat, a calendar entry, a text message, a call, a delivery. */
export const alwaysOutside = (id: string): boolean => /^(eml|cnv|cev|sms|cal|dlv)_/.test(id);

/** Only what a command printed is behind it, also when an agent has since written it down somewhere (host/src/seams/text-source.ts). It counts as outside like the rest; the check on a person's own computer leaves it out. */
export const fromCommand = (source: string): boolean => source.startsWith("terminal.");
/** The source to name when there are more: a mail or a page before what a command printed, so that never hides them. */
export const worst = (sources: Iterable<string>): string | null => {
  const all = [...sources];
  return all.find((s) => !fromCommand(s)) ?? all[0] ?? null;
};

type From = { source: string; thread_id: string | null };
const CHUNK = 400;

/** The millisecond an id was made, written with or without dashes (lib/ids.ts); null for any other id. */
export function madeAt(id: string): number | null {
  const hex = id.slice(id.indexOf("_") + 1).replaceAll("-", "");
  return /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(hex) ? parseInt(hex.slice(0, 12), 16) : null;
}

function some<T>(ids: readonly string[], ask: (marks: string, part: readonly string[]) => unknown[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    out.push(...(ask(part.map(() => "?").join(", "), part) as T[]));
  }
  return out;
}

/** The chats outside words ever entered: a person's next message lifts the hold, not where the words came from. */
export const outsideChats = (db: Reads, threads: readonly string[]): Map<string, string> =>
  new Map(some<{ thread_id: string; source: string }>(threads, (m, p) => db.all(`SELECT thread_id, source FROM gate_taint WHERE thread_id IN (${m})`, ...p)).map((r) => [r.thread_id, r.source]));

/** Those of these that came from outside, each with its source, leaving out what the chats in `own` wrote themselves. */
export function fromOutside(db: Reads, ids: readonly string[], own: readonly string[] = []): Map<string, string> {
  const theirs = (r: From): boolean => r.thread_id === null || !own.includes(r.thread_id);
  const found = new Map<string, string>();
  for (const r of some<From & { id: string }>(ids, (m, p) => db.all(`SELECT id, source, thread_id FROM gate_text_source WHERE id IN (${m})`, ...p))) if (theirs(r)) found.set(r.id, r.source);
  for (const [id, source] of outsideChats(db, ids.filter((i) => i.startsWith("thr_") && !own.includes(i)))) found.set(id, source);
  // a write that failed or was cut off: what it was about, and everything made while it ran
  for (const r of (db.all(`SELECT source, thread_id, ids, at, "until" FROM gate_text_open`) as (From & { ids: string; at: number; until: number | null })[]).filter(theirs)) {
    const about = JSON.parse(r.ids) as string[];
    for (const i of ids) {
      const made = madeAt(i);
      if (fromCommand(found.get(i) ?? "terminal.") && (about.includes(i) || (made !== null && made >= r.at && made <= (r.until ?? Infinity)))) found.set(i, r.source);
    }
  }
  return found;
}
