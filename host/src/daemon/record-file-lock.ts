// An agent names a file in a record. The record's folder is open to everybody who opens the record, so the file goes there only when that shows it to nobody new, or when the agent wrote the file itself, in the same
// chat, from things all of the new readers may open, and no guest is among them. Every other file stays where it is and the agent hears so in the answer to its call. One decision for both: the listener that moves the file and the answer ask here.
// In memory, for the newest changes and files only. What is not known any more (a restart, very many files in between) stays closed.
import type { CommitBatch } from "../invoke.ts";
import type { ReadResource } from "../seams/answer-reads.ts";

type Thing = { type: string; id: string };
/** What the agent wrote, for whom and in which chat, and what it had read by then. */
type Own = { agent: string; asker: string; place: string; reads: ReadResource[] };
type Named = { asker: string; agent: string | undefined; place: string | undefined; record: string; files: string[]; decided: Map<string, Promise<Decision>> };
/** `own`: the state of the file this was decided on; undefined when nobody new gets in. */
type Decision = { open: boolean; readers: string[]; own?: Own | undefined };

export interface RecordFileLockDeps {
  /** Who could open the file in this place, and can not now. Throws while that is not known. */
  newReaders(file: Thing, place: Thing, asker: string): string[];
  opens(person: string, thing: Thing): boolean;
  /** Somebody from outside the company, or not known to be from inside: the person is asked before they get anything. */
  guest(person: string): boolean;
  /** Would a page show it to somebody new there? */
  pagesWiden(file: Thing, folderId: string, asker: string): boolean;
  /** What the agent has read there up to now. */
  reads(place: string, agent: string, asker: string): ReadResource[];
  /** May all of these people open everything the words were made from? `place`: the chat they were written in. */
  wordsOpen(ask: { reads: ReadResource[]; readers: string[]; agent: string; asker: string; place: string }): Promise<boolean>;
  /** The changes being saved right now: who opens a new record is known once they are done. */
  saved(): Promise<unknown>;
  /** The people as one phrase: "Ben and Tess", "everyone in the company". */
  names(people: readonly string[], asker: string): Promise<string>;
  warn(msg: string, attrs: Record<string, unknown>): void;
}
export interface RecordFileLock {
  /** Before the change is in the log: a listener may be handed it as soon as it is there. */
  note(b: CommitBatch): void;
  /** May this file open with the record this change named it in? `folderId`: the folder it would go to, once that is known. */
  mayOpen(eventId: string, fileId: string, folderId?: string): Promise<boolean>;
  /** What the agent is told about the files of these changes that stay closed. */
  notice(eventIds: readonly string[]): Promise<string | undefined>;
}

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const filesIn = (v: unknown): string[] => {
  if (typeof v === "string") return v.startsWith("fil_") ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(filesIn);
  return typeof obj(v)["fileId"] === "string" ? filesIn(obj(v)["fileId"]) : [];
};
const MAKES: ReadonlySet<string> = new Set(["files.create", "files.create_many"]);
/** What the agent changes with these is looked at again: the words are in the call. Any other change ends the trust in the file. */
const AGAIN: ReadonlySet<string> = new Set([...MAKES, "files.write", "files.rename"]);
/** News of a file that puts no words in it. A kind that is not named here ends the trust, so a new one is safe before anybody thought of it. */
const QUIET: ReadonlySet<string> = new Set(["file.moved", "file.starred", "file.agent_read", "preview.ready", "preview.failed"]);
/** The words are in the call itself. A stored blob holds something else's words. */
const ownWords = (input: unknown): boolean => {
  const i = obj(input);
  const all = Array.isArray(i["files"]) ? i["files"].map((f) => obj(f)["content"]) : [i["content"]];
  return all.every((c) => c === undefined || typeof c === "string" || Object.keys(obj(c)).every((k) => k === "text" || k === "base64"));
};
/** The people as one phrase, each by the name the asker sees. */
export async function namesOf(people: readonly string[], members: readonly string[], asker: string, call: (cap: string, input: unknown, person: string) => Promise<unknown>): Promise<string> {
  const all = members.length >= 3 && members.every((p) => p === asker || people.includes(p));
  const rest = all ? people.filter((p) => !members.includes(p)) : people;
  const said: string[] = all ? ["everyone in the Space"] : [];
  const shown = rest.slice(0, 3 - said.length);
  for (const id of shown) {
    const got = await call("access.principals.get", { principal: { kind: "person", id } }, asker).catch(() => null);
    const name = obj(obj(got)["principal"])["name"];
    said.push(typeof name === "string" && name.trim() !== "" ? name.trim().slice(0, 60) : "somebody you can not see");
  }
  if (rest.length > shown.length) said.push(`${rest.length - shown.length} more`);
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}
function trim<V>(m: Map<string, V>, max: number): void {
  for (const k of m.keys()) {
    if (m.size <= max) break;
    m.delete(k);
  }
}

export function createRecordFileLock(d: RecordFileLockDeps, max = 5000): RecordFileLock {
  const own = new Map<string, Own>();
  const named = new Map<string, Named>();

  function noteFile(b: CommitBatch, fileId: string, made: boolean): void {
    const by = b.by;
    const had = own.get(fileId);
    own.delete(fileId);
    if (!by?.direct || by.agent === undefined || by.place === undefined || !ownWords(by.input)) return;
    const mine = had !== undefined && had.agent === by.agent && had.asker === by.asker && had.place === by.place;
    if (!(made ? MAKES.has(b.cap) : mine && AGAIN.has(b.cap))) return;
    // the file itself is no source of its own words
    const now = d.reads(by.place, by.agent, by.asker).filter((r) => !(r.type === "file" && r.id === fileId));
    const reads = new Map([...(mine ? had.reads : []), ...now].map((r) => [`${r.type}:${r.id ?? ""}`, r]));
    own.set(fileId, { agent: by.agent, asker: by.asker, place: by.place, reads: [...reads.values()] });
    trim(own, max);
  }

  /** Every file this change touched, whoever made it: a comment, a mark or a name carries words too, and the reads kept for the file are not where those came from. */
  function noteFiles(b: CommitBatch): void {
    const said = new Set<string>(), changed = new Set<string>(), made = new Set<string>();
    for (const e of b.events) {
      const fileId = obj(e.payload)["fileId"];
      if (typeof fileId !== "string") continue;
      said.add(fileId);
      if (!QUIET.has(e.type)) changed.add(fileId);
      if (e.type === "file.created") made.add(fileId);
    }
    // a change that tells nobody, like naming a version
    const asked = obj(b.by?.input)["fileId"];
    if (b.cap.startsWith("files.") && typeof asked === "string" && !said.has(asked)) changed.add(asked);
    for (const fileId of changed) noteFile(b, fileId, made.has(fileId));
  }

  async function decide(n: Named, fileId: string): Promise<Decision> {
    const file = { type: "file", id: fileId }, record = { type: "record", id: n.record };
    let readers: string[] = [];
    try {
      await d.saved();
      // a record the asker can not open is one the server does not know yet, or not any more: nobody can say who opens it
      if (!d.opens(n.asker, record)) return { open: false, readers };
      readers = d.newReaders(file, record, n.asker);
      if (readers.length === 0) return { open: true, readers };
      const o = own.get(fileId);
      if (o === undefined || o.agent !== n.agent || o.asker !== n.asker || o.place !== n.place) return { open: false, readers };
      const guests = readers.filter((p) => d.guest(p));
      if (guests.length > 0) return { open: false, readers: guests };
      return { open: await d.wordsOpen({ reads: o.reads, readers, agent: o.agent, asker: o.asker, place: o.place }), readers, own: o };
    } catch (e) {
      d.warn("a file an agent named in a record stays closed: who could open it there is not known", { fileId, recordId: n.record, error: e instanceof Error ? e.message : String(e) });
      return { open: false, readers };
    }
  }
  function decisionOf(n: Named, fileId: string): Promise<Decision> {
    const had = n.decided.get(fileId);
    if (had) return had;
    const made = decide(n, fileId);
    n.decided.set(fileId, made);
    return made;
  }

  return {
    note(b) {
      noteFiles(b);
      for (const e of b.events) {
        const p = obj(e.payload);
        if (b.by === undefined || (e.type !== "record.created" && e.type !== "record.updated") || typeof p["recordId"] !== "string") continue;
        const prev = obj(p["prev"]);
        const files = Object.entries(obj(p["fields"])).flatMap(([k, v]) => {
          const had = new Set(filesIn(prev[k]));
          return filesIn(v).filter((id) => !had.has(id));
        });
        if (files.length === 0) continue;
        named.set(e.id, { asker: b.by.asker, agent: b.by.agent, place: b.by.place, record: p["recordId"], files: [...new Set(files)], decided: new Map() });
        trim(named, max);
      }
    },
    async mayOpen(eventId, fileId, folderId) {
      const n = named.get(eventId);
      if (n === undefined || !n.files.includes(fileId)) return false;
      const got = await decisionOf(n, fileId);
      // somebody wrote in it since: those words were not looked at
      if (!got.open || (got.own !== undefined && own.get(fileId) !== got.own)) return false;
      if (folderId === undefined) return true;
      const file = { type: "file", id: fileId };
      return d.newReaders(file, { type: "folder", id: folderId }, n.asker).every((p) => got.readers.includes(p)) && !d.pagesWiden(file, folderId, n.asker);
    },
    async notice(eventIds) {
      const closed = new Set<string>(), readers = new Set<string>();
      let asker = "";
      for (const id of eventIds) {
        const n = named.get(id);
        for (const f of n?.files ?? []) {
          const got = await decisionOf(n!, f);
          if (got.open) continue;
          asker = n!.asker;
          closed.add(f);
          got.readers.forEach((p) => readers.add(p));
        }
      }
      if (closed.size === 0) return undefined;
      const one = closed.size === 1;
      const who = readers.size === 0 ? "it is not known who could open" : `${await d.names([...readers], asker)} could open`;
      return `${one ? "The file is" : `${closed.size} files are`} named in the record but ${one ? "stays" : "stay"} private, because ${who} ${one ? "it" : "them"} there. Move ${one ? "it" : "them"} there if they should, your person is asked then.`;
    },
  };
}
