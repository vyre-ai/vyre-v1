// What an agent has read in each chat (seams/answer-reads.ts): in modules.db on a running server, so a restart keeps it; in memory where there is no database (unit tests).
import type { RawDb } from "../ctx/db.ts";
import { asName, isName } from "./answer-names.ts";

export interface KeptRead {
  type: string;
  id: string | null;
  cleared: boolean;
  /** the people it was read for */
  askers: string[];
}
/** past this a chat read too much to list: one marker makes every check treat it as unknown, which never shares */
const MAX_PER_CHAT = 1_000;
const MAX_MEMORY_CHATS = 2_000;

type Note = { thread: string; agent: string; asker: string; resource: { type: string; id: string | null } };
type Row = { type: string; id: string; asker: string; cleared: number };

let db: RawDb | null = null;
const memory = new Map<string, Map<string, Row>>();

/** The server hands over modules.db at boot (and takes it back when it stops). */
export function keepReadsIn(to: RawDb | null): void {
  db = to;
  memory.clear();
}

const rowsOf = (thread: string, agent: string): Row[] =>
  db
    ? (db.all(
        "SELECT resource_type AS type, resource_id AS id, asker, cleared FROM host_agent_read WHERE thread = ? AND agent = ?",
        thread,
        agent,
      ) as Row[])
    : [...(memory.get(`${thread} ${agent}`)?.values() ?? [])];

function put(thread: string, agent: string, row: Row): void {
  if (db) {
    db.run(
      "INSERT INTO host_agent_read (thread, agent, resource_type, resource_id, asker, cleared) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (thread, agent, resource_type, resource_id, asker) DO UPDATE SET cleared = MIN(cleared, excluded.cleared)",
      thread,
      agent,
      row.type,
      row.id,
      row.asker,
      row.cleared,
    );
    return;
  }
  const k = `${thread} ${agent}`;
  let m = memory.get(k);
  if (!m) {
    if (memory.size >= MAX_MEMORY_CHATS) memory.delete(memory.keys().next().value as string);
    m = new Map();
    memory.set(k, m);
  }
  const at = `${row.type} ${row.id} ${row.asker}`;
  m.set(at, { ...row, cleared: Math.min(row.cleared, m.get(at)?.cleared ?? 1) });
}

/** Keep reads. Answers the ones the chat did not hold before, as `type:id`. */
export function keepReads(n: Omit<Note, "resource">, reads: readonly Note["resource"][], cleared: boolean): Set<string> {
  const rows = rowsOf(n.thread, n.agent);
  const had = new Set(rows.map((r) => `${r.type}:${r.id}`));
  const fresh = new Set<string>();
  // counted apart: a long list of names must not make a chat count as one that read too much
  const names = rows.filter(isName).length;
  const room = { names: MAX_PER_CHAT - names, words: MAX_PER_CHAT - (rows.length - names) };
  for (const r of reads) {
    const at = `${r.type}:${r.id ?? ""}`;
    if (!had.has(at) && !fresh.has(at)) {
      const sort = isName(r) ? "names" : "words";
      if (room[sort] <= 0) {
        put(n.thread, n.agent, { type: sort === "names" ? asName({ type: "*", id: null }).type : "*", id: "", asker: "", cleared: 0 });
        continue;
      }
      room[sort] -= 1;
      fresh.add(at);
    }
    put(n.thread, n.agent, { type: r.type, id: r.id ?? "", asker: n.asker, cleared: cleared ? 1 : 0 });
  }
  return fresh;
}

export function forgetRead(thread: string, agent: string, r: { type: string; id: string }): void {
  if (db)
    db.run(
      "DELETE FROM host_agent_read WHERE thread = ? AND agent = ? AND resource_type = ? AND resource_id = ?",
      thread,
      agent,
      r.type,
      r.id,
    );
  else for (const [at, row] of memory.get(`${thread} ${agent}`) ?? []) if (row.type === r.type && row.id === r.id) memory.get(`${thread} ${agent}`)!.delete(at);
}

/** The agents that have read something in this chat. */
export const readersIn = (thread: string): string[] =>
  db
    ? (db.all("SELECT DISTINCT agent FROM host_agent_read WHERE thread = ?", thread) as Array<{ agent: string }>).map((r) => r.agent)
    : [...memory.keys()].filter((k) => k.startsWith(thread)).map((k) => k.slice(thread.length + 1));

/** What a line quoted from a chat may be made from. A person's own message: nothing more. An agent's words, or what one of its tools gave (kept under the person it was for): all that agents read there. */
export const behindQuote = (q: { threadId: string; source: string; author: { kind: string } }): Array<KeptRead & { agent: string }> =>
  q.source === "message" && q.author.kind === "person"
    ? []
    : readersIn(q.threadId).flatMap((agent) => keptReads(q.threadId, agent).map((r) => ({ ...r, agent })));

// A helper chat and the chat it works for read as one: each is handed the other's words (the brief going down, the answer coming back), whichever agent works in them.
// The link is a row of its own under no agent, written both ways, so it is found by the same key as a read.
const KIN = "^kin";

export function linkReads(a: string, b: string): void {
  put(a, "", { type: KIN, id: b, asker: "", cleared: 0 });
  put(b, "", { type: KIN, id: a, asker: "", cleared: 0 });
}

/** Words were put somewhere else: that place now holds what their writer had read, for whoever works there. One way only, as it stands now. */
export function handOn(from: string, agent: string, to: string, except?: ReadonlySet<string>): void {
  if (from === to) return;
  for (const r of allKept(from, agent).filter((x) => !except?.has(`${x.type}:${x.id ?? ""}`))) for (const asker of r.askers) put(to, "", { type: r.type, id: r.id ?? "", asker, cleared: 0 });
}

/** A chat that starts with words of another one (a copy, or one carried on from a message) holds all that agents had read there. What is read in it later stays its own. */
export function startsWith(from: string, to: string): void {
  for (const agent of new Set(["", ...readersIn(from)])) handOn(from, agent, to);
}

/** The other chats linked to this one, through as many links as there are. */
function kinOf(thread: string): string[] {
  const seen = new Set([thread]);
  for (const t of seen) for (const r of rowsOf(t, "")) if (r.type === KIN) seen.add(r.id);
  seen.delete(thread);
  return [...seen];
}

const allRowsOf = (thread: string): Row[] =>
  db
    ? (db.all("SELECT resource_type AS type, resource_id AS id, asker, cleared FROM host_agent_read WHERE thread = ?", thread) as Row[])
    : [...memory].flatMap(([k, m]) => (k.startsWith(`${thread} `) ? [...m.values()] : []));

/** What this chat holds of what was read. Names an agent only saw in a list are left out: they hold no write back (seams/answer-names.ts). */
export const keptReads = (thread: string, agent: string): KeptRead[] => allKept(thread, agent).filter((r) => !isName(r));

/** The same, with the names. */
export function allKept(thread: string, agent: string): KeptRead[] {
  const out = new Map<string, KeptRead>();
  // "cleared" was judged against the readers of the chat it was read in, so from another chat it counts as not cleared
  const kin = kinOf(thread).flatMap((t) => allRowsOf(t).map((r) => ({ ...r, cleared: 0 })));
  for (const r of [...rowsOf(thread, agent), ...rowsOf(thread, ""), ...kin]) {
    if (r.type === KIN) continue;
    const at = `${r.type} ${r.id}`;
    const have = out.get(at);
    if (!have) out.set(at, { type: r.type, id: r.id === "" ? null : r.id, cleared: r.cleared === 1, askers: [r.asker] });
    else {
      have.cleared = have.cleared && r.cleared === 1;
      have.askers.push(r.asker);
    }
  }
  return [...out.values()];
}
