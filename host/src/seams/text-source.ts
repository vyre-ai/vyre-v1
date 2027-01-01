// Where text came from (kernel law 6). What an agent writes in a chat that read outside words is labelled, and so is what someone outside writes. An agent that reads a labelled thing has its chat
// marked before the answer reaches it, so its next send, payment or change of access waits for a yes (gate-hook.ts).
// A handler saves with no transaction around it, so the ids it makes are not known until after they are saved. The write is therefore put down first (gate_text_open) and taken away once its labels
// are saved. A stop in between leaves the row, and everything made in that time counts as from outside: too much is labelled then, never too little.
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { HostError } from "../routes/errors.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { CtxSeed } from "../invoke.ts";
import { pointer } from "../routes/resource.ts";
import { mintId } from "../../../lib/ids.ts";
import { alwaysOutside, fromCommand, fromOutside, madeAt, outsideChats, worst } from "../../../lib/text-from.ts";
import { holding, writtenBehind } from "../../../lib/page-files.ts";
import { ARRIVALS, CHAT_COPIES, onlyLooksAtProgress, onlyLooksIfOpen, onlyUses, savesFromLink, withoutGoalChat } from "../../../lib/outside.ts";
import { agentOf, clearSetting, settingAsked, settingsShown, settingsWritten, takenBack } from "./settings-source.ts";
import { GUEST_CAPS } from "../../../kernel/src/authorize/guest-caps.ts";

type Announced = Pick<EventEnvelope, "type" | "entity" | "entityId" | "payload">;
export interface TextWrite {
  /** The marked things this call was given: the calls it makes are made from them too. */
  madeFrom?: readonly string[];
  /** The handler finished: label what it wrote. Before the events are committed, so nobody is woken by an unlabelled thing. */
  wrote(events: readonly Announced[], output: unknown): Promise<void>;
  /** It threw, perhaps after saving something. `kept` is the news that is written all the same, as a refused sign-in is. */
  failed(error?: unknown, kept?: readonly Pick<EventEnvelope, "id">[]): void;
}
export interface TextSource {
  /** The caller, with the call named as an arrival when a guest makes it: a guest is a stranger with a place in one chat. What the call does on the way inherits it. */
  arriving(cap: CapabilityDef, seed: CtxSeed): CtxSeed;
  /** Null when nothing outside is behind this write. */
  begin(cap: CapabilityDef, input: unknown, seed: CtxSeed): TextWrite | null;
  /** Throws when the label cannot be looked up or the chat cannot be marked; the answer must then not be given. */
  read(cap: CapabilityDef, input: unknown, output: unknown, seed: CtxSeed, since?: number): Promise<void>;
}
export interface TextSourceDeps {
  db: { all(sql: string, ...args: unknown[]): unknown[]; run(sql: string, ...args: unknown[]): unknown };
  /** the Space's records, where the links to other apps are kept */
  records: { all(sql: string, ...args: unknown[]): unknown[] };
  now(): number;
  /** The name a guest chose for themselves; undefined for anybody who is not a guest. */
  guest(who: string): string | undefined;
  /** where an event of this type keeps the id of what it is about, as its contract says ("/taskId") */
  subject(type: string): string | undefined;
  /** the thread and the threads above it */
  threads(id: string): string[];
  mark(threads: string[], source: string): Promise<void>;
}

const ID = /^[a-z][a-z0-9]{1,11}_[0-9a-z][0-9a-z_-]{3,}$/;
/** Who, not what: these ids are in nearly every answer, and carry no text of their own unless they are what was asked for. */
const WHO = /^(usr|agt|act|svc|spc|grp|rol)_/;

/** What a stranger's words came through, never what they are: the mailbox, the calendar, the form, the phone number, the folder. */
const PLACE = /^(mbx|cld|frm|num|fld)_/;
/** Kept before labels existed, or by a sync that announces nothing: what a form or a booking made, what a mounted drive holds, what another app keeps in step. */
const CAME_IN = [
  { at: "db", table: "forms_submission", id: "record_id" },
  { at: "db", table: "forms_booking", id: "record_id" },
  { at: "db", table: "mounts_item", id: "file_id" },
  { at: "records", table: "sy_links", id: "local_id" },
] as const;
/** News of a record's own fields. A mail matched to a contact names the contact too, and leaves it the Space's own. */
const RECORD_NEWS = /^(record|resource)\./;
const CHUNK = 400;
/** These put the words of the file they are given into another. */
const COPIES_FILE = new Set(["files.copy", "sites.artifact_publish"]);

/** A Forum event is addressed to the people who may hear it (a project post to its project), not to what was written: that is the post, which the answer and the payload name. */
const ADDRESSED_ONLY = /^forum\./;
/** News that only names the person it is for: ids, counts and fixed choices, nobody's words. Any other news about a person labels them. A closed task of a stranger's once labelled the owner, and every chat that looked them up asked. */
const ONLY_NAMES = new Set(["notification.seen", "notification.capped", "away.cleared", "channel.member_added", "channel.member_removed"]);
/** An id written into a line of words, as the lines of a person's profile carry their fact ("[fct_...] Likes tea"). */
const WRITTEN = /\[([a-z][a-z0-9]{1,11}_[0-9a-z][0-9a-z_-]{3,95})\]/g;

/** Every id anywhere in a value. */
export function idsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  const todo = [value];
  while (todo.length) {
    const v = todo.pop();
    if (typeof v === "string") {
      if (v.length < 100 && ID.test(v)) out.add(v);
      else if (v.includes("[")) for (const m of v.matchAll(WRITTEN)) out.add(m[1]!);
    } else if (v !== null && typeof v === "object") for (const x of Object.values(v)) todo.push(x);
  }
  return out;
}

/** The thing an event is named after, where it is kept: "message.received" is about /messageId. News of a chat's message, goal or plan points at the chat, not at the thing. */
const named = (event: string): string => `/${event.split(".")[0]}Id`;

/** The id a contract points at, in an input or an event. */
function idAt(place: unknown, value: unknown): string[] {
  const v: unknown = typeof place === "string" && place.startsWith("/") ? pointer(value, place) : undefined;
  return typeof v === "string" && ID.test(v) ? [v] : [];
}

/**
 * A stranger who was not let in: the door kept no more than a count and the news of it, so nothing made beside it is theirs. Without this every wrong password would leave a row, and each read looks at all rows.
 * Only the refusal itself (auth.*), and only at the door: any other error may have come after something was saved.
 */
const turnedAway = (cap: CapabilityDef, error: unknown): boolean =>
  cap.name.startsWith("identity.") && (error instanceof HostError || error instanceof VyreErr) && error.error.code.startsWith("auth.");

export function createTextSource(d: TextSourceDeps): TextSource {
  // writes a stop cut off: they ended, at the latest, now
  d.db.run(`UPDATE gate_text_open SET "until" = ? WHERE "until" IS NULL`, d.now());

  const there = new Set<string>();
  const cameIn = (ids: readonly string[]): string | null => {
    for (const { at, table, id } of CAME_IN) {
      const db = d[at];
      // a Space without that part has no such table; one that gets it later is seen then
      if (!there.has(table) && db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length === 0) continue;
      there.add(table);
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        if (db.all(`SELECT 1 FROM ${table} WHERE ${id} IN (${part.map(() => "?").join(", ")}) LIMIT 1`, ...part).length > 0) return table;
      }
    }
    return null;
  };
  const stored = (input: unknown): string[] => [...idsIn(input)].filter((i) => i.startsWith("blb_"));
  /** A copy says nothing of where its words came from: the first file does. A file made from rows says as little: the rows do. */
  const copied = (cap: CapabilityDef, input: unknown, madeFrom: readonly string[], byAgent: boolean): string | null => {
    // stored content it names, as an attachment is, counts like a file it copies
    const ids = [...(COPIES_FILE.has(cap.name) ? idAt("/fileId", input) : madeFrom), ...stored(input)];
    // only an agent can pass on content it found in a file; looking for the files that hold it takes a walk through all of them, too slow for each file a person uploads
    if (byAgent) ids.push(...holding(d.db, ids));
    if (ids.length === 0) return null;
    const label = worst(fromOutside(d.db, ids).values());
    return label !== null && !fromCommand(label) ? label : (cameIn(ids) ?? label);
  };
  const outsideIn = (threads: readonly string[]): string | null => worst(outsideChats(d.db, threads).values());

  /** The guest as a person is not text, so an id alone says nothing. The name they typed is. */
  const showsGuestName = (input: unknown, output: unknown): boolean => {
    const names = [...idsIn([input, output])].filter((i) => i.startsWith("usr_")).flatMap((i) => d.guest(i) || []);
    if (names.length === 0) return false;
    // a list may tidy a name before it shows it, so both sides are compared with every run of spaces as one
    const tidy = (s: string): string => s.replace(/\s+/g, " ").trim();
    const shown = JSON.stringify(output, (_key, v: unknown) => (typeof v === "string" ? tidy(v) : v)) ?? "";
    return names.map(tidy).some((n) => n !== "" && shown.includes(JSON.stringify(n).slice(1, -1)));
  };
  // The news that a guest joined carries the name they chose, cut and tidied as news is: the line itself is theirs, whatever their name is later
  const newsOfGuest = (name: string, input: unknown): boolean => {
    const e = (input as { event?: { name?: unknown; payload?: { personId?: unknown } } } | null)?.event;
    return name === "host.hook.consumer.notifications.fanout" && e?.name === "member.joined" && d.guest(String(e.payload?.personId)) !== undefined;
  };

  return {
    arriving(cap, seed) {
      // looking, following and marking as read carry no words
      const quiet = cap.effects === "read" || GUEST_CAPS[cap.name] === "view";
      if (quiet || seed.outside !== undefined || seed.principal.kind !== "person" || d.guest(seed.principal.id) === undefined) return seed;
      return { ...seed, outside: cap.name };
    },
    begin(cap, input, seed) {
      const arrival = seed.outside ?? (seed.principal.kind === "actor" || ARRIVALS.has(cap.name) || savesFromLink(cap.name, input) || newsOfGuest(cap.name, input) ? cap.name : undefined);
      if (arrival === undefined && onlyUses(cap.name, input)) return null;
      // a stranger's words are no chat's own, also when an agent let them in
      const thread = arrival === undefined ? (seed.from ?? seed.thread ?? null) : null;
      const own = thread ? d.threads(thread) : [];
      // a yes lets a call run as the person; the words are still the agent's
      const byAgent = agentOf(seed);
            const chat = arrival === undefined && byAgent ? outsideIn(own) : null;
      const made = arrival === undefined && (chat === null || fromCommand(chat)) ? copied(cap, input, seed.madeFrom ?? [], byAgent) : null;
      // What a person or an automation makes was made from what the call was given: the rows merged, the file imported, the chat copied. An agent has its chat for that.
      // A chat, or a turn in it, says where to look and not what was said there. A turn that starts while a mail is saved would else pass the label on to what memory learns from it, and that to every turn after.
      const given =
        seed.principal.kind === "agent" ? [] : [...idsIn(input)].filter((i) => !WHO.test(i) && !PLACE.test(i) && (!/^(thr|trn)_/.test(i) || CHAT_COPIES.has(cap.name)));
      const from = arrival !== undefined ? `outside:${arrival}` : (worst([chat, made].filter((x) => x !== null)) ?? (given.length ? worst(fromOutside(d.db, given).values()) : null));
      if (from === null) {
        const mine = takenBack(d.db, cap.name, input, seed);
        const began = d.now();
        return mine === undefined ? null : { wrote: async () => clearSetting(d.db, mine, began), failed: () => undefined };
      }
      // known only from what the call was given: an old thing it names back was not made by it
      // The same for the host's own wrapper round a step: a step that only finds rows answers with rows nobody made.
      const onlyGiven = arrival === undefined && chat === null && (made === null || cap.name.startsWith("host.hook."));
      // what this call does inside itself is made from the same: an import writes its rows through another call
      const marked = from !== null && chat === null && made === null && given.length ? [...fromOutside(d.db, given).keys()] : undefined;
      const byGuest = seed.principal.kind === "person" && d.guest(seed.principal.id) !== undefined;
      const open = mintId("txo", d.now());
      const at = d.now();
      // known before it runs: what it changes, and the id the caller chose for what it makes
      const places = [(cap.resource as { id?: unknown } | undefined)?.id, "/clientId", ...(cap.emits ?? []).map((e) => named(String(e)))];
      const about = [...new Set(places.flatMap((p) => idAt(p, input)))].filter((i) => !WHO.test(i) && !(arrival !== undefined && PLACE.test(i))).concat(settingAsked(cap.name, input, seed));
      d.db.run(`INSERT INTO gate_text_open (id, source, thread_id, ids, at) VALUES (?, ?, ?, ?, ?)`, open, from, thread, JSON.stringify(about), at);
      return {
        ...(marked ? { madeFrom: marked } : {}),
        async wrote(events, output) {
          const only = arrival === undefined ? events : events.filter((e) => !e.entityId?.startsWith("rec_") || RECORD_NEWS.test(e.type) || (madeAt(e.entityId) ?? at) >= at);
          const all = new Set(
            only.flatMap((e) => ADDRESSED_ONLY.test(e.type) ? [] : [...[e.entity, e.entityId].filter((i): i is string => i !== undefined && ID.test(i)), ...idAt(d.subject(e.type), e.payload)].filter((i) => !(ONLY_NAMES.has(e.type) && i.startsWith("usr_")))),
          );
          for (const e of events) for (const i of idAt(named(e.type), e.payload)) if (!WHO.test(i)) all.add(i);
          // a routine's words run later: changing one is writing it, though its event is named after the agent
          if (cap.name === "agents.routine.save") for (const i of idAt("/routineId", input)) all.add(i);
          // anything new it names was made by it, or beside it (a message speaks for its blocks)
          for (const i of idsIn([events.map((e) => e.payload), output])) if (!WHO.test(i) && !i.startsWith("blk_") && (madeAt(i) ?? -1) >= at) all.add(i);
          // a write that announces nothing: what it was about, and what it answers
          if ((cap.emits ?? []).length === 0) {
            for (const i of about) all.add(i);
            for (const i of idsIn(output)) if (!WHO.test(i) && !(onlyGiven && (madeAt(i) ?? -1) < at)) all.add(i);
          }
          // an agent's or a guest's write that could have announced itself and did not, as a step they start on a goal: what they wrote on holds their words all the same.
          // Not what comes in by itself: mail matched to a contact leaves the contact the Space's own.
          else if ((chat !== null || byGuest) && events.length === 0 && !onlyLooksAtProgress(cap)) for (const i of about) if (!i.startsWith("thr_")) all.add(i);
          // who arrives, or who is told of it, is not what came in: the owner of a new company is nobody yet when they start it
          if (arrival !== undefined) for (const i of all) if (i.startsWith("usr_")) all.delete(i);
          // a folder the stranger's words only came through keeps its own name; one made now is named by them
          if (arrival !== undefined) for (const i of all) if (PLACE.test(i) && !(i.startsWith("fld_") && (madeAt(i) ?? -1) >= at)) all.delete(i);
          // the content that came with it is theirs before anybody saves it as a file
          if (arrival !== undefined) for (const i of stored(input)) all.add(i);
          // the server writes a page's files as itself, so no call of this chat names them
          for (const i of writtenBehind(d.db, [...all].filter((x) => x.startsWith("sit_")), at)) all.add(i);
          for (const i of settingsWritten(events)) {
            // the new words took the place of the old ones, and so does their label
            d.db.run(`DELETE FROM gate_text_source WHERE id = ?`, i);
            all.add(i);
          }
          const chats = [...all].filter((i) => i.startsWith("thr_"));
          const others = chats.filter((i) => !own.includes(i));
          if (others.length) await d.mark(others, `${fromCommand(from) ? "terminal." : ""}text:${cap.name}`);
          for (const i of all)
            if (!chats.includes(i))
              // two chats wrote it: neither may take it for its own
              d.db.run(
                `INSERT INTO gate_text_source (id, source, thread_id, at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET thread_id = CASE WHEN gate_text_source.thread_id IS excluded.thread_id THEN excluded.thread_id END, source = CASE WHEN gate_text_source.source LIKE 'terminal.%' THEN excluded.source ELSE gate_text_source.source END`,
                i,
                from,
                thread,
                d.now(),
              );
          d.db.run(`DELETE FROM gate_text_open WHERE id = ?`, open);
        },
        failed(error, kept = []) {
          if (arrival !== undefined && turnedAway(cap, error)) {
            // the name they typed is in the news
            for (const e of kept) d.db.run(`INSERT OR IGNORE INTO gate_text_source (id, source, thread_id, at) VALUES (?, ?, ?, ?)`, e.id, from, null, d.now());
            d.db.run(`DELETE FROM gate_text_open WHERE id = ?`, open);
            return;
          }
          d.db.run(`UPDATE gate_text_open SET "until" = ? WHERE id = ?`, d.now(), open);
        },
      };
    },
    async read(cap, input, output, seed, since = Number.POSITIVE_INFINITY) {
      // a read that keeps something, as reading a list in does: what it made new is made from what it was given
      const kept = [...idsIn(output)].filter((i) => !WHO.test(i) && (madeAt(i) ?? -1) >= since);
      const source = kept.length ? worst(fromOutside(d.db, [...idsIn(input)].filter((i) => !WHO.test(i) && !PLACE.test(i) && !i.startsWith("thr_"))).values()) : null;
      if (source) for (const i of kept) d.db.run(`INSERT OR IGNORE INTO gate_text_source (id, source, thread_id, at) VALUES (?, ?, ?, ?)`, i, source, null, d.now());
      const chat = seed.into ?? (agentOf(seed) ? seed.thread : undefined);
      // a module that asks which of its rows hold outside words, only to leave those words out, has shown this chat nothing
      if (cap.name === "gate.text.outside" && (input as { toLeaveOut?: boolean }).toLeaveOut === true) return;
      if (!chat || (seed.keyTake && onlyUses(cap.name, input)) || onlyLooksIfOpen(cap.name, seed)) return;
      const own = d.threads(chat);
      if (showsGuestName(input, output)) return d.mark(own, `text:${cap.name}`);
      const ids = idsIn(input);
      for (const i of idsIn(withoutGoalChat(cap.name, output))) if (!WHO.test(i)) ids.add(i);
      for (const i of settingsShown(cap.name, input, output, seed)) ids.add(i);
      if (ids.size === 0) return;
      // an answer that shows a stranger's mail or chat; not the answer to sending one
      const kinds = cap.effects === "read" && [...idsIn(output)].some(alwaysOutside);
      const labels = [...fromOutside(d.db, [...ids], own).values()];
      const came = kinds || cameIn([...ids]) !== null;
      if (came || labels.length > 0) await d.mark(own, `${!came && labels.every(fromCommand) ? "terminal." : ""}text:${cap.name}`);
    },
  };
}
