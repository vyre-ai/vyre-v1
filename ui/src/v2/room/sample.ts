// The prototype's Demo calls project and its five threads, and an in-memory provider that answers every query and action.
// The room renders fully from this alone. No timers: every answer is immediate so tests are exact.
import { onlyEmoji } from "./emoji.ts";
import { TEST_START } from "../clock.ts";
import { connectChat, sampleConnect } from "./sample-connect.ts";
import { asOne, rowsOf } from "./turns.ts";
import { laterAsk, longHold, longHoldChat } from "./sample-holds.ts";
import { headFor } from "./model.ts";
import type { Block, Composer, AccessNeed, KeyNeed, Message, Person, RawHold, RoomHead, Running, Thread, ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import { contextWork, isContextChat } from "./sample-context.ts";
import { WEB, WEB_THREADS, webHead, webRead, webViews } from "./sample-web.ts";
import { CALLS } from "./threads-data.ts";
import type { RawThread } from "./threads-data.ts";

export const ME = "jordan";
export const PROJECT = "calls";

export const PEOPLE: Person[] = [
  { id: "jordan", name: "Jordan Lee", color: "#A8684A", agent: false },
  { id: "mira", name: "Mira", color: "#6B7FD7", agent: true },
  { id: "otto", name: "Otto", color: "#C28A3B", agent: true },
  { id: "sage", name: "Sage", color: "#5F7F63", agent: true },
  { id: "rook", name: "Rook", color: "#7D7468", agent: true },
  { id: "priya", name: "Priya Nair", color: "#5F7F63", agent: false },
  { id: "sam", name: "Sam Ortiz", color: "#7D7468", agent: false },
];

/** The prototype's own thread rows (THREADS-SAMPLE.js): same names, same state lines, spend adding up to the project's. */
const THREADS: Thread[] = CALLS.threads.map((t) => ({
  id: t.id,
  name: t.name,
  status: t.state === "needsYou" ? "needs" : t.state,
  state: t.stateLine,
  ...(t.question ? { question: t.question } : {}),
  faces: [...t.faces],
  moved: t.lastMoved,
}));

/** The held send behind the Replies and bookings question: an email to Dana Kim, as the Gate parks it (what the held card reads). */
const DANA_HOLD: RawHold = {
  title: "Send the price answer to Dana Kim",
  summary: "It goes out from your address, once.",
  blocks: [
    {
      type: "approval",
      data: {
        cap: "mail.send",
        act: "send",
        input: { to: [{ address: "dana.kim@tidewater.example", name: "Dana Kim" }], subject: "Re: price for 40 seats", text: "Hi Dana,\n\nFor 40 seats the price is $29 a seat a month, billed yearly.\nThat includes setup and the first month of support.\n\nWould Tuesday at 10:00 suit for a short call?\n\nJordan" },
      },
    },
  ],
};

/** A held test read of a Vault key: Mira wants to check the Instantly connection with the stored key. */
const KEY_HOLD: RawHold = {
  title: "Check the Instantly connection",
  blocks: [{ type: "approval", data: { cap: "automations.try_read", act: "read", input: { method: "GET", path: "/v1/accounts", domains: ["api.instantly.ai"], vaultItemId: "vi_1" } } }],
};

/** Blocks the prototype draws in these messages and the shared thread data does not carry, keyed by message id (thread id, dash, index in the shared data). */
const BLOCKS: Record<string, Block[]> = {
  "v3-9": [
    { kind: "email", title: "Version 3", subject: "Fewer no-shows at {clinic}", body: ["Hi {first name}, most clinics lose two or three appointments a day to no-shows. Northwind reminds patients by text and fills the gap from your waiting list.", "Worth ten minutes this week?"] },
    { kind: "file", name: "version-3.pdf", meta: "94 words, 1 page" },
  ],
  "v3-6": [{ kind: "pictures", title: "The test emails", items: [{ label: "Dental, calm" }, { label: "Dental, bright" }, { label: "Physio, calm" }] }],
  "replies-10": [{ kind: "table", title: "Booked so far", head: ["Clinic", "When", "Who"], rows: [["Coastline Dental", "Tue 10:00", "Mira"], ["Tidewater Clinic", "Thu 14:00", "Otto"]] }],
  "followup-4": [{ kind: "held", title: "Held send", what: "Draft two to 120 clinics", until: "Monday 09:00" }],
};

function viewOf(t: RawThread, thread: Thread): ThreadView {
  const messages: Message[] = [];
  let day = "Today";
  let since: string | undefined;
  let wantSince = false;
  t.messages.forEach((m, i) => {
    const id = t.id + "-" + i;
    const at = m.at ?? "";
    if (m.kind === "day") day = m.text ?? day;
    else if (m.kind === "since") wantSince = true;
    else {
      if (wantSince) {
        since = id;
        wantSince = false;
      }
      if (m.kind === "message") messages.push({ k: "m", id, day, at, seq: messages.length + 1, by: m.by ?? "", text: m.text ?? "", ...(BLOCKS[id] ? { blocks: BLOCKS[id] } : {}) });
      else if (m.kind === "note") {
        const b = m.body ?? [];
        messages.push({
          k: "note",
          id,
          day,
          at,
          ...(m.by ? { by: m.by } : {}),
          text: m.text ?? "",
          facts: { why: b[0] ?? "Not recorded", used: b[1] ?? "The project's files and tools", allowedBy: "The project's rules", checked: b[2] ?? "Nothing else was waiting on it" },
        });
      } else if (m.kind === "quiet") messages.push({ k: "line", id, day, at, text: m.text ?? "", ...(m.opensThread ? { thread: m.opensThread } : {}) });
      else if (m.kind === "handover") messages.push({ k: "line", id, day, at, text: nameOf(m.from) + " passed this to " + nameOf(m.to) + ", " + (m.text ?? "") });
      else messages.push({ k: "line", id, day, at, text: nameOf(m.by) + " started " + (m.count ?? 0) + " subagents " + (m.text ?? "") });
    }
  });
  const mine = messages.filter((m) => m.k === "m" && m.by === ME);
  const lastMine = mine[mine.length - 1];
  if (lastMine && lastMine.k === "m") lastMine.seenBy = thread.faces.slice(0, 2);
  // the newest reply of this chat saved something, so the memory mark can be seen
  const told = messages.filter((m) => m.k === "m" && m.by !== ME).at(-1);
  if (t.id === "v3" && told?.k === "m") told.saved = { from: 0, to: 2 };
  // a chat other people share says it in a line of its own
  if (t.id === "bounce") messages.push({ k: "line", id: "bounce-noted", day, at: "", text: "Bounced addresses are checked on Mondays.", noted: { id: "fact_shared", text: "Bounced addresses are checked on Mondays.", at: 1 } });
  if (t.state === "needsYou" && t.question)
    messages.push({ k: "ask", id: t.id + "-ask", day, at: "now", by: t.faces[0] ?? "mira", question: t.question, what: "Nothing goes out until you approve.", yes: "Allow", no: "Not yet", ...(t.id === "v3" ? { price: "Sending costs about $3." } : {}), ...(t.id === "replies" ? { task: "tk_dana" } : {}) });
  if (t.id === "followup") messages.push({ k: "ask", id: "followup-key", day, at: "now", by: "mira", question: "Waiting for your OK", what: "", yes: "Allow", no: "Deny", task: "tk_key" });
  return { thread, messages, ...(since ? { since } : {}), ...(t.liveLine ? { live: { by: t.liveLine.who, text: t.liveLine.text } } : {}) };
}

const nameOf = (id: string | undefined): string => PEOPLE.find((p) => p.id === id)?.name ?? "Someone";

function views(): Record<string, ThreadView> {
  const out: Record<string, ThreadView> = {};
  for (const t of CALLS.threads) out[t.id] = viewOf(t, THREADS.find((x) => x.id === t.id) as Thread);
  return out;
}

const COMPOSER: Composer = {
  lead: "mira",
  models: [{ id: "claude-opus-5-6", name: "Claude Opus 5.6" }, { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }],
  accounts: [{ id: "work", name: "Claude", sub: "Work", driver: "claude_code" }, { id: "personal", name: "Claude", sub: "Personal", driver: "claude_code", code: "expired" }, { id: "openai", name: "OpenAI", sub: "Key", driver: "openai" }],
  model: "claude-opus-5-6",
  account: "work",
};
// the sample's real models know the engine's four thinking levels
for (const m of COMPOSER.models) {
  if (!m.id.includes("-")) continue;
  m.efforts = ["low", "medium", "high", "max"];
  m.defaultEffort = "high";
}

export interface SampleData {
  data: SurfaceCtx["data"];
  /** what the sample did, for tests */
  log: { a: string; input: unknown }[];
}

export function createSampleData(): SampleData {
  let own = false;
  const placed: Record<string, { target: "device" | "space" | "server"; deviceId?: string }> = {};
  const threads: Thread[] = THREADS.map((t) => ({ ...t, faces: [...t.faces] }));
  const vs = { ...views(), ...webViews() };
  const web: Thread[] = structuredClone(WEB_THREADS);
  for (const v of Object.values(vs)) v.thread = threads.find((t) => t.id === v.thread.id) ?? web.find((t) => t.id === v.thread.id) ?? v.thread;
  let last: string | null = null;
  let n = 0;
  let running: Running[] = [];
  /* what was picked under the message box */
  const picked: { model?: string; account?: string; effort?: string } = {};
  const log: SampleData["log"] = [];
  const service = sampleConnect();
  const key: KeyNeed = { name: "Stripe", reason: "To add up last month's payments.", by: "mira", fields: ["value"], state: "waiting", own: true, mine: true, folder: "vf_team" };
  const ask: AccessNeed = { by: "mira", kind: "folder", name: "Invoices 2026", level: "edit", note: "To file last month's invoices.", state: "waiting", mine: true };
  const subs = new Set<{ q: string; input: unknown; on: (v: unknown) => void }>();
  const asObj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
  const view = (id: unknown): ThreadView => {
    let v = vs[String(id)];
    /* a chat the shell has just started: empty, with whoever it was started with */
    const fresh = /^th_new(?:_(.+))?$/.exec(String(id));
    if (!v && fresh) {
      const who = PEOPLE.find((p) => p.id === (fresh[1] ?? "mira"));
      const th: Thread = { id: String(id), name: who?.name ?? "Chat", status: "active", state: "", faces: who ? [who.id] : [], moved: "" };
      threads.push(th);
      v = vs[th.id] = { thread: th, messages: [] };
    }
    /* a chat where an agent waits for a key: only its own address opens it */
    if (!v && id === "th_key") {
      const th: Thread = { id: "th_key", name: "Weekly numbers", status: "needs", state: "Waiting for a key", faces: ["mira"], moved: "now" };
      threads.push(th);
      const at = { day: "Today", at: "now" };
      v = vs[th.id] = { thread: th, messages: [{ k: "m", id: "key-1", ...at, by: "mira", text: "I can read last month's payments once I have the key." }, { k: "ask", id: "need:vrq_1", ...at, by: "mira", question: "Needs a key: Stripe", what: "", yes: "Save", no: "Deny", task: "vrq_1", need: true }] };
    }
    /* a chat where an agent asks for access: only its own address opens it */
    if (!v && id === "th_access") {
      const th: Thread = { id: "th_access", name: "Invoices", status: "needs", state: "Waiting for access", faces: ["mira"], moved: "now" };
      threads.push(th);
      const at = { day: "Today", at: "now" };
      v = vs[th.id] = { thread: th, messages: [{ k: "m", id: "access-1", ...at, by: "mira", text: "I can file these once I may change that folder." }, { k: "ask", id: "access:arq_1", ...at, by: "mira", question: "Asked for access", what: "", yes: "Allow", no: "Deny", task: "arq_1", access: true }] };
    }
    if (!v && isContextChat(String(id))) {
      const th: Thread = { id: String(id), name: String(id) === "th_ctx" ? "Price for 40 seats" : "Outbound calls, week 12", status: "active", state: "", faces: ["mira"], moved: "now" };
      threads.push(th);
      v = vs[th.id] = { thread: th, messages: [{ k: "m", id: "ctx-1", day: "Today", at: "now", by: "mira", text: "I have the price list and the pricing page. Shall I write the answer?" }] };
    }
    const long = v ? null : (longHoldChat(String(id)) ?? connectChat(String(id)));
    if (long) {
      threads.push(long.thread);
      v = vs[long.thread.id] = long.view;
    }
    if (!v) throw new Error("no such thread");
    return v;
  };
  const copy = <T,>(x: T): T => structuredClone(x);
  const putAway = new Set<unknown>();
  /** requests whose answer a test makes fail (room.hold.fail) */
  const failing = new Set<unknown>();
  /** requests a test ended, with why (room.hold.end) */
  const ended = new Map<unknown, string>();
  /** what a test changed about a waiting request (room.hold.change) */
  const reworded = new Map<unknown, { data?: Record<string, unknown> | undefined; digest?: string | undefined }>();
  const heldNow = (task: unknown): RawHold | null => {
    let raw = longHold(task, ME);
    const change = reworded.get(task);
    if (raw && change) raw = { ...raw, ...(change.digest ? { digest: change.digest } : {}), blocks: raw.blocks.map((b) => ({ ...b, data: { ...(b.data as Record<string, unknown>), ...change.data } })) };
    const why = ended.get(task);
    if (raw && why !== undefined) return { ...raw, closed: true, ended: "not_needed", endedWhy: why };
    return raw && putAway.has(task) ? { ...raw, snoozedUntil: Date.UTC(2100, 0, 1) } : raw;
  };
  const snapshot = (v: ThreadView): ThreadView => copy(v);
  const needsYou = (): boolean => threads.some((t) => t.status === "needs");

  function read(q: string, input: unknown): unknown {
    const i = asObj(input);
    const alone = String(i["project"] ?? "");
    if (alone) own = alone.startsWith("c:");
    if (alone.startsWith("c:th_new") || alone === "c:th_key" || alone === "c:th_access" || alone === "c:th_connect" || isContextChat(alone) || alone.startsWith("c:th_hold_")) view(alone.slice(2));
    const isWeb = alone === WEB || i["id"] === WEB || i["projectId"] === WEB || i["channelId"] === "chn_web" || i["folderId"] === "fld_web";
    if (isWeb && q === "room.project.threads") return copy(web);
    const project = isWeb ? webRead(q) : undefined;
    if (project !== undefined) return project;
    switch (q) {
      case "room.threads":
        return copy(String(i["project"] ?? "").startsWith("c:") ? threads.filter((t) => t.id === String(i["project"]).slice(2)) : threads);
      case "room.thread":
        return snapshot(view(i["thread"]));
      case "room.older":
        return { messages: [], before: null };
      case "room.old_full":
        return { messages: [] };
      case "room.brief":
        return "# A chat, from Vyre\n\n## The job\n> The sample has no real chat to copy.";
      case "room.hold":
        return i["task"] === "tk_dana" ? copy(DANA_HOLD) : i["task"] === "tk_key" ? copy(KEY_HOLD) : heldNow(i["task"]);
      case "room.need.access":
        return copy(ask);
      case "room.need.key":
        return copy(key);
      case "room.need.connect":
        return service.need();
      case "room.connect.told":
        return { state: "asked", title: "Stripe" };
      case "room.hold.key":
        return { found: true, itemId: "vi_1", handle: "#Instantly", name: "Instantly API key", host: "api.instantly.ai" };
      case "room.hold.bind":
        return null;
      case "room.hold.text":
        return null;
      case "room.pause":
        return null;
      case "room.waits":
        return [];
      case "room.running":
        return running;
      case "room.live":
        return null;
      case "room.work":
        return contextWork(String(i["thread"] ?? i["threadId"] ?? i["id"] ?? ""));
      case "room.crew":
        return null;
      // no voice is set up in the sample company
      case "room.talk":
        return "unset";
      case "room.speaks":
        return false;
      case "room.skills":
        return [{ name: "/handover", hint: "Write down where a job stands so someone else can take it", insert: "/handover ", group: "Skills" }, { name: "/letters", hint: "Short letters in our own voice", insert: "/letters ", group: "Skills" }, { name: "/weekly-review", hint: "What moved this week, what is stuck, what is next", insert: "/weekly-review ", group: "Skills" }];
      case "room.people":
        return copy(PEOPLE);
      case "room.last":
        return last;
      case "room.forward_to":
        return threads.map((t) => ({ id: t.id, name: t.name, readers: [...new Set([ME, ...t.faces])] }));
      case "room.folder_notes":
        return { folder: null, files: [] };
      case "room.space":
        return { name: "Harbor Co" };
      case "room.places": {
        // a chat with other people has no choice; in an agent's own chat one computer is off
        const id = String(i["thread"] ?? "");
        const space = { target: "space" as const, name: "The Space", online: true };
        if (!own) return { private: false, pinned: false, effective: { target: "space" }, options: [space] };
        const automatic = { target: "device" as const, deviceId: "dev_studio" };
        return { private: true, pinned: !!placed[id], effective: placed[id] ?? automatic, automatic, options: [{ target: "device", deviceId: "dev_studio", name: "Studio", online: true }, { target: "device", deviceId: "dev_air", name: "MacBook Air", online: false, reason: "Off" }, space] };
      }
      case "room.full":
        return null;
      case "room.brain": {
        const { lead: _who, ...lists } = COMPOSER;
        return copy({ ...lists, ...picked });
      }
      case "room.wrote": {
        const v = view(i["thread"]);
        const m = v.messages.find((x) => x.k === "m" && x.id === String(i["messageId"]));
        const model = COMPOSER.models.find((x) => (x.efforts ?? []).length);
        if (!m || !model) return null;
        return { model: model.id, effort: "high", on: "Studio" };
      }
      case "room.kept":
        return [{ id: "fact_demo", text: "Demo calls are booked on weekday mornings.", at: 1, thread: "v3" }];
      case "room.ai.models":
        return copy(i["account"] === "openai" ? [{ id: "openai/gpt-5", name: "GPT-5" }, { id: "openai/gpt-5-mini", name: "GPT-5 mini" }] : COMPOSER.models);
      case "room.ai.used":
        return i["account"] === "work" ? { pct: 42 } : null;
      case "room.composer": {
        /* a chat opened alone is led by whoever is in it */
        const solo = String(i["project"] ?? "").startsWith("c:") ? threads.find((t) => t.id === String(i["project"]).slice(2)) : undefined;
        return copy(solo?.faces[0] ? { ...COMPOSER, lead: solo.faces[0] } : COMPOSER);
      }
      case "room.head": {
        const th = view(i["thread"]).thread;
        if (alone === WEB) return webHead({ id: th.id, name: th.name });
        if (String(i["project"] ?? "").startsWith("c:")) return headFor(String(i["project"]), th);
        const head: RoomHead = {
          project: { id: PROJECT, name: CALLS.project, short: "Calls" },
          faces: ["mira", "otto", "sage"],
          number: "3 of 10 demos booked",
          state: needsYou() ? "needs you" : "on pace",
          trend: [0, 0, 1, 1, 2, 2, 3],
          thread: { id: th.id, name: th.name },
        };
        return head;
      }
      case "chatmenu.chat":
        return { threadId: i["threadId"], title: view(i["threadId"]).thread.name, members: [] };
      default:
        throw new Error("unknown query " + q);
    }
  }
  const notify = (): void => {
    for (const s of subs) s.on(read(s.q, s.input));
  };

  function refresh(th: Thread): void {
    const v = view(th.id);
    const open = v.messages.find((m) => m.k === "ask" && !m.answered);
    if (open && open.k === "ask") {
      th.status = "needs";
      th.state = "Waiting for your OK";
      th.question = open.question;
    } else if (th.status === "needs") {
      th.status = "active";
      th.state = "Working on it";
      delete th.question;
    }
  }

  const sample: SampleData = {
    log,
    data: {
      get: (q, input) => Promise.resolve().then(() => read(q, input)),
      stream: () => ({ send() {}, close() {} }),
      watch: (q, input, on) => {
        const s = { q, input, on };
        subs.add(s);
        return () => {
          subs.delete(s);
        };
      },
      act: (a, input) =>
        Promise.resolve().then(() => {
          const i = asObj(input);
          // files and the call that counts them can not be copied; the log keeps their names
          const { onStored: _count, files, ...plain } = i;
          log.push({ a, input: copy(files ? { ...plain, files: (files as File[]).map((x) => x.name) } : plain) });
          switch (a) {
            case "room.home.say":
              return { sent: true, reason: "", agentId: "mira", name: "Mira", threadId: "th_new" };
            case "room.send": {
              const v = view(i["thread"]);
              const replyTo = typeof i["replyTo"] === "string" ? i["replyTo"] : "";
              const text = String(i["text"] ?? "").trim();
              const files = (i["files"] ?? []) as File[];
              if (!text && !files.length) return { ok: false };
              const th = v.thread;
              const said = "n" + ++n;
              v.messages.push({ k: "m", id: said, day: "Today", at: "now", by: ME, text, seenBy: [], ...(replyTo ? { replyTo } : {}), ...(files.length ? { blocks: files.map((f) => ({ kind: "file" as const, name: f.name, meta: "" })) } : {}) });
              if (th.name === "New thread") th.name = text.length > 40 ? text.slice(0, 39) + "…" : text;
              if (th.status === "done") {
                th.status = "active";
                th.state = "Working on it";
              }
              th.moved = "now";
              // an agent already at work reads it at its next step: nothing comes back yet
              if (!v.live) v.messages.push({ k: "m", id: "n" + ++n, day: "Today", at: "now", by: COMPOSER.lead, text: onlyEmoji(text) ? "\u{1F600}" : "On it." });
              const me = v.messages.filter((m) => m.k === "m" && m.by === ME);
              const lastMine = me[me.length - 1];
              if (lastMine && lastMine.k === "m") lastMine.seenBy = [COMPOSER.lead];
              notify();
              return { ok: true, message: said };
            }
            case "room.aside.ask":
              return { aside: "aside-1" };
            case "room.aside.keep":
            case "room.aside.close":
              return { ok: true };
            case "room.now":
              return { how: "moved", moved: 1 };
            case "room.running.stop":
              running = running.filter((r) => r.id !== i["run"]);
              return { ok: true };
            case "room.background":
              running = [...running, { id: "run_" + (running.length + 1), by: String(i["agent"] ?? "mira"), began: TEST_START - 95_000, mayStop: true }];
              return { how: "moved", moved: 1 };
            case "room.warm":
              return { ok: true };
            case "room.unqueue":
              return { dropped: true };
            case "room.unsay": {
              const v = view(i["thread"]);
              const at = v.messages.findIndex((x) => x.id === i["message"]);
              if (at >= 0) v.messages.splice(at, 1);
              notify();
              return { ok: true };
            }
            case "room.message.heart":
            case "room.message.edit":
            case "room.message.delete":
            case "room.message.pin":
            case "room.message.unpin": {
              const v = view(i["thread"]);
              const m = v.messages.find((x) => x.id === i["message"]);
              if (!m || m.k !== "m") return { ok: false };
              if (a === "room.message.heart") m.hearts = i["remove"] ? (m.hearts ?? []).filter((x) => x !== ME) : [...(m.hearts ?? []), ME];
              else if (a === "room.message.edit") Object.assign(m, { text: String(i["text"]), edited: true });
              else if (a === "room.message.delete") v.messages.splice(v.messages.indexOf(m), 1);
              else m.pinned = a === "room.message.pin";
              notify();
              return { ok: true };
            }
            case "room.message.task":
            case "room.message.forward":
              return { ok: true };
            case "room.talk.session":
            case "room.talk.end":
              return { ok: false };
            case "room.stop": {
              const v = view(i["thread"]);
              const left = i["agent"] ? asOne(rowsOf(v.live).filter((r) => r.by !== i["agent"])) : null;
              if (left) v.live = left;
              else {
                delete v.live;
                v.thread.state = "Stopped by you";
              }
              notify();
              return { ok: true };
            }
            case "room.hold.put_away":
            case "room.hold.bring_back":
              if (a === "room.hold.put_away") putAway.add(i["task"]);
              else putAway.delete(i["task"]);
              notify();
              return { ok: true };
            // samples only: what the Gate does when nobody has to answer any more
            case "room.hold.change":
              reworded.set(i["task"], { data: i["data"] as Record<string, unknown> | undefined, digest: i["digest"] as string | undefined });
              notify();
              return { ok: true };
            case "room.hold.end":
              ended.set(i["task"], String(i["why"] ?? ""));
              notify();
              return { ok: true };
            case "room.hold.add":
              view(i["thread"]).messages.push(laterAsk(String(i["thread"]), String(i["name"])));
              notify();
              return { ok: true };
            case "room.hold.fail":
              failing.add(i["task"]);
              return { ok: true };
            case "room.answer": {
              const v = view(i["thread"]);
              const m = v.messages.find((x) => x.id === i["ask"]);
              if (!m || m.k !== "ask") return { ok: false };
              if (failing.has(m.task)) throw new Error("The mail server did not take it.");
              m.answered = i["answer"] === "yes" ? "yes" : "no";
              v.messages.push({ k: "note", id: "n" + ++n, day: "Today", at: "now", by: m.by, text: m.answered === "yes" ? "You approved: " + m.question : "You said not yet: " + m.question, facts: { why: m.what, used: "Your answer", allowedBy: "You", checked: "Nothing else was waiting on it" } });
              refresh(v.thread);
              notify();
              return { ok: true };
            }
            case "room.thread.new":
            case "room.thread.continue":
            case "room.thread.fork": {
              const id = "t-new" + ++n;
              const th: Thread = { id, name: "New thread", status: "active", state: "Empty", faces: [COMPOSER.lead], moved: "now" };
              threads.unshift(th);
              const nv: ThreadView = { thread: th, messages: [] };
              const from: Record<string, unknown> = a !== "room.thread.new" ? { thread: i["thread"], message: i["message"] } : {};
              if (from["thread"]) {
                const src = vs[String(from["thread"])];
                const quoted = src?.messages.find((x) => x.id === from["message"]);
                nv.messages.push({ k: "ref", id: "r" + ++n, day: "Today", at: "now", text: quoted && quoted.k === "m" ? quoted.text : "an earlier message", thread: String(from["thread"]) });
                th.name = "From: " + (src?.thread.name ?? "another thread");
              }
              vs[id] = nv;
              notify();
              return { thread: id };
            }
            case "room.compact":
              return { ok: true };
            case "chatmenu.archive":
            case "chatmenu.unarchive": {
              const th = threads.find((t) => t.id === String(i["threadId"])) ?? web.find((t) => t.id === String(i["threadId"]));
              if (th) th.archived = a === "chatmenu.archive";
              notify();
              return { ok: true };
            }
            case "chatmenu.rename": {
              const id = String(i["threadId"]), name = String(i["title"]);
              const th = threads.find((t) => t.id === id);
              if (th) th.name = name;
              view(id).thread.name = name;
              notify();
              return { ok: true };
            }
            case "room.access.give":
            case "room.access.no":
              ask.state = a === "room.access.give" ? "granted" : "declined";
              notify();
              return { ok: true };
            case "room.connect.give":
            case "room.connect.ask":
            case "room.connect.again":
              service.act(a, i);
              notify();
              return { ok: true };
            case "room.key.give":
            case "room.key.no":
              if (i["id"] === "vrq_2") {
                service.act(a, i);
                notify();
                return { ok: true };
              }
              key.state = a === "room.key.give" ? "fulfilled" : "declined";
              notify();
              return { ok: true };
            case "room.brain.set":
              if (i["model"]) picked.model = String(i["model"]);
              if (i["account"]) picked.account = String(i["account"]);
              if (i["effort"]) picked.effort = String(i["effort"]);
              return { ok: true };
            case "room.lead":
            case "room.mark":
              return { ok: true };
            case "room.viewing":
              return { ok: true };
            case "room.seen": {
              const v = view(i["thread"]);
              delete v.since;
              last = v.thread.id;
              return { ok: true };
            }
            case "room.project.propose":
              return { name: "The chat you brought", goals: [{ title: "First outcome", done: "It is checked" }], tasks: [], files: [] };
            case "room.project.make":
              return { projectId: "atlas" };
            case "room.goal.start":
            case "room.offer.answer":
            case "room.allow.set":
            case "room.ask-again":
            case "room.unkeep":
            case "room.place.set": {
              if (i["target"] === "auto") delete placed[String(i["thread"])];
              else placed[String(i["thread"])] = { target: i["target"] as "device" | "space" | "server", ...(i["device"] ? { deviceId: String(i["device"]) } : {}) };
              return { ok: true };
            }
            case "room.pause":
            case "room.resume":
            case "room.retry":
            case "room.run_on_server":
            case "room.untrash":
            case "room.run_here":
              return { ok: true };
            default:
              throw new Error("unknown action " + a);
          }
        }),
    },
  };
  return sample;
}

const QUERY_NAMES = ["room.places", "room.space", "room.talk", "room.kept", "room.waits", "room.running", "room.crew", "room.work", "room.forward_to", "chatmenu.chat", "room.goal", "room.record", "room.channel", "room.team", "room.managers", "room.old_chats", "room.filecount", "room.goalcount", "room.goalstates", "room.files_open", "room.project.threads", "room.hold", "room.need.key", "room.need.connect", "room.connect.told", "room.need.access", "room.hold.key", "room.hold.bind", "room.hold.text", "room.live", "room.pause", "room.head", "room.threads", "room.thread", "room.old_full", "room.brief", "room.brain", "room.wrote", "room.ai.models", "room.ai.used", "room.full", "room.folder_notes", "room.composer", "room.people", "room.last", "room.skills"];
const ACTION_NAMES = ["room.place.set", "room.allow.set", "room.offer.answer", "room.ask-again", "room.hold.put_away", "room.hold.bring_back", "room.unkeep", "chatmenu.archive", "chatmenu.unarchive", "room.message.heart", "room.message.edit", "room.message.delete", "room.message.pin", "room.message.unpin", "room.message.task", "room.message.forward", "room.lead", "room.mark", "room.key.give", "room.key.no", "room.connect.give", "room.connect.ask", "room.connect.again", "room.access.give", "room.access.no", "room.brain.set", "room.compact", "room.old_chat.continue", "room.project.propose", "room.project.make", "room.send", "room.home.say", "room.talk.session", "room.talk.end", "room.read_aloud", "room.aside.ask", "room.aside.keep", "room.aside.close", "room.now", "room.background", "room.running.stop", "room.unqueue", "room.unsay", "room.stop", "room.warm", "room.crew.stop", "room.answer", "room.thread.new", "room.thread.fork", "room.thread.continue", "room.seen", "room.viewing", "room.retry", "room.run_on_server", "room.untrash", "room.run_here", "room.pause", "room.resume", "room.goal.start", "chatmenu.rename", "room.hold.end", "room.hold.change", "room.hold.add", "room.hold.fail"];

/** The same answers as a SampleSet, for the shared harness and provider (ui/src/v2/provider). One state per page load. */
export const sample: Record<string, (input: unknown) => Promise<unknown>> = (() => {
  const s = createSampleData();
  const set: Record<string, (input: unknown) => Promise<unknown>> = {};
  for (const n of QUERY_NAMES) set[n] = (i) => s.data.get(n, i);
  for (const n of ACTION_NAMES) set[n] = (i) => s.data.act(n, i);
  return set;
})();
